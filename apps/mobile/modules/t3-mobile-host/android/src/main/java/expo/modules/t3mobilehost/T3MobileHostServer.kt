package expo.modules.t3mobilehost

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketException
import java.net.SocketTimeoutException
import java.util.concurrent.CancellationException
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.SynchronousQueue
import java.util.concurrent.ThreadFactory
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

data class MobileHostServerStatusData(
  val running: Boolean,
  val port: Int,
  val connectedClients: Int,
  val bindAddress: String = "0.0.0.0",
  val error: String? = null,
) {
  fun toMap(): Map<String, Any?> = mapOf(
    "running" to running,
    "port" to port,
    "connectedClients" to connectedClients,
    "clientCount" to connectedClients,
    "bindAddress" to bindAddress,
    "error" to error,
  )
}

data class HttpResponseData(
  val status: Int,
  val headers: Map<String, String>,
  val bodyBytes: ByteArray,
)

class T3MobileHostServer(
  private val listener: Listener,
) {
  interface Listener {
    fun onHttpRequest(event: Map<String, Any?>)
    fun onWsOpen(event: Map<String, Any?>)
    fun onWsMessage(event: Map<String, Any?>)
    fun onWsClose(event: Map<String, Any?>)
    fun onStatusChanged(status: MobileHostServerStatusData)
  }

  private class WsClientConnection(
    val clientId: String,
    val socket: Socket,
  ) {
    private val writeLock = Any()
    private val closeFrameSent = AtomicBoolean(false)

    @Volatile
    var closed = false

    fun sendFrame(opcode: Int, payload: ByteArray): Boolean {
      if (closed || socket.isClosed) return false
      val frame = HttpWsCodec.encodeWebSocketFrame(opcode, payload)
      return synchronized(writeLock) {
        if (closed || socket.isClosed) return@synchronized false
        try {
          val out = socket.getOutputStream()
          out.write(frame)
          out.flush()
          true
        } catch (_: IOException) {
          closed = true
          runCatching { socket.close() }
          false
        }
      }
    }

    fun sendCloseOnce(code: Int, reason: String) {
      if (!closeFrameSent.compareAndSet(false, true)) return
      val frame = HttpWsCodec.encodeCloseFrame(code, reason)
      synchronized(writeLock) {
        if (socket.isClosed) return
        runCatching {
          val out = socket.getOutputStream()
          out.write(frame)
          out.flush()
        }
      }
    }

    fun close(code: Int = 1000, reason: String = "") {
      if (closed) return
      closed = true
      sendCloseOnce(code, reason)
      runCatching { socket.close() }
    }
  }

  companion object {
    const val DEFAULT_PORT = 3774
    const val MAX_WS_CLIENTS = 16
    const val MAX_WS_FRAME_BYTES = 4 * 1024 * 1024
    private const val CORE_WORKER_THREADS = 2
    private const val MAX_WORKER_THREADS = 32
    private const val WORKER_KEEP_ALIVE_SECONDS = 30L
    private const val HTTP_REQUEST_TIMEOUT_SECONDS = 30L
    private const val INITIAL_READ_TIMEOUT_MS = 30_000
    private const val WS_READ_IDLE_TIMEOUT_MS = 120_000
  }

  private val stateLock = Any()
  private val wsAdmissionLock = Any()
  private val pendingHttp = ConcurrentHashMap<String, CompletableFuture<HttpResponseData>>()
  private val wsClients = ConcurrentHashMap<String, WsClientConnection>()
  private val requestSeq = AtomicLong(0L)
  private val clientSeq = AtomicLong(0L)
  private val workerThreadSeq = AtomicInteger(0)

  @Volatile
  private var running = false

  @Volatile
  private var boundPort = 0

  private var serverSocket: ServerSocket? = null
  private var acceptThread: Thread? = null
  private var workerPool: ExecutorService? = null

  fun start(port: Int = DEFAULT_PORT): MobileHostServerStatusData {
    val targetPort = if (port == 0) 0 else port.coerceIn(1024, 65535)
    val status = synchronized(stateLock) {
      if (running && (targetPort == 0 || boundPort == targetPort)) {
        return@synchronized getStatus()
      }
      if (running) {
        stopLocked(emitEvent = false)
      }

      val socket = try {
        ServerSocket().apply {
          reuseAddress = true
          bind(InetSocketAddress(InetAddress.getByName("0.0.0.0"), targetPort), 64)
        }
      } catch (err: Throwable) {
        return@synchronized MobileHostServerStatusData(
          running = false,
          port = 0,
          connectedClients = 0,
          error = err.message ?: "Failed to bind port $targetPort",
        )
      }

      val pool = ThreadPoolExecutor(
        CORE_WORKER_THREADS,
        MAX_WORKER_THREADS,
        WORKER_KEEP_ALIVE_SECONDS,
        TimeUnit.SECONDS,
        SynchronousQueue(),
        ThreadFactory { runnable ->
          Thread(runnable, "T3MobileHost-Worker-${workerThreadSeq.incrementAndGet()}").apply {
            isDaemon = true
          }
        },
      )

      serverSocket = socket
      workerPool = pool
      boundPort = socket.localPort
      running = true

      val acceptor = Thread({ acceptLoop(socket, pool) }, "T3MobileHost-Accept").apply {
        isDaemon = true
      }
      acceptThread = acceptor
      acceptor.start()
      getStatus()
    }

    listener.onStatusChanged(status)
    return status
  }

  fun stop(): MobileHostServerStatusData {
    val status = synchronized(stateLock) {
      stopLocked(emitEvent = false)
      getStatus()
    }
    listener.onStatusChanged(status)
    return status
  }

  fun getStatus(): MobileHostServerStatusData = MobileHostServerStatusData(
    running = running,
    port = if (running) boundPort else 0,
    connectedClients = wsClients.size,
  )

  fun respondHttp(
    requestId: String,
    status: Int,
    headers: Map<String, String>,
    bodyBytes: ByteArray,
  ): Boolean {
    val future = pendingHttp.remove(requestId) ?: return false
    return future.complete(HttpResponseData(status, headers, bodyBytes))
  }

  fun sendWsMessage(clientId: String, data: String, isBinary: Boolean): Boolean {
    val client = wsClients[clientId] ?: return false
    val opcode = if (isBinary) HttpWsCodec.WS_OPCODE_BINARY else HttpWsCodec.WS_OPCODE_TEXT
    val payload = if (isBinary) {
      HttpWsCodec.decodeBase64(data)
    } else {
      data.toByteArray(Charsets.UTF_8)
    }
    val sent = client.sendFrame(opcode, payload)
    if (!sent && client.closed) {
      wsClients.remove(clientId, client)
      listener.onStatusChanged(getStatus())
    }
    return sent
  }

  fun closeWsClient(clientId: String, code: Int = 1000, reason: String = ""): Boolean {
    val client = wsClients.remove(clientId) ?: return false
    client.close(code, reason)
    listener.onStatusChanged(getStatus())
    return true
  }

  private fun stopLocked(emitEvent: Boolean) {
    running = false
    boundPort = 0

    val socket = serverSocket
    serverSocket = null
    runCatching { socket?.close() }

    for ((id, future) in pendingHttp.entries) {
      pendingHttp.remove(id)
      future.cancel(true)
    }

    for ((id, client) in wsClients.entries) {
      wsClients.remove(id)
      client.close(1001, "Server stopped")
    }

    val pool = workerPool
    workerPool = null
    runCatching { pool?.shutdownNow() }
    acceptThread = null

    if (emitEvent) {
      listener.onStatusChanged(getStatus())
    }
  }

  private fun acceptLoop(socket: ServerSocket, pool: ExecutorService) {
    while (running && !socket.isClosed) {
      val client = try {
        socket.accept()
      } catch (_: SocketException) {
        break
      } catch (_: IOException) {
        if (!running || socket.isClosed) break
        continue
      }

      try {
        client.tcpNoDelay = true
        pool.execute { handleConnection(client) }
      } catch (_: RejectedExecutionException) {
        runCatching {
          client.soTimeout = 1_000
          writeSimpleJson(client, 503, "Mobile host server is busy")
        }
        runCatching { client.close() }
      } catch (_: Throwable) {
        runCatching { client.close() }
      }
    }
  }

  private fun handleConnection(socket: Socket) {
    try {
      socket.soTimeout = INITIAL_READ_TIMEOUT_MS
      val input = socket.getInputStream()
      val request = try {
        HttpWsCodec.parseHttpRequest(input)
      } catch (err: IllegalArgumentException) {
        writeSimpleJson(socket, 400, err.message ?: "Bad request")
        return
      } ?: return

      val remoteAddress = (socket.remoteSocketAddress as? InetSocketAddress)
        ?.address
        ?.hostAddress
        .orEmpty()
      val requestOrigin = request.headers["origin"]

      if (request.method == "OPTIONS") {
        val response = HttpWsCodec.formatHttpResponse(
          status = 204,
          headers = emptyMap(),
          bodyBytes = ByteArray(0),
          requestOrigin = requestOrigin,
        )
        val out = socket.getOutputStream()
        out.write(response)
        out.flush()
        return
      }

      if (request.isWebSocketUpgrade) {
        handleWebSocket(socket, request, remoteAddress)
        return
      }

      handleHttpRequest(socket, request, remoteAddress)
    } catch (_: Throwable) {
      // Connection closed or reset by remote peer.
    } finally {
      runCatching { socket.close() }
    }
  }

  private fun handleHttpRequest(
    socket: Socket,
    request: ParsedHttpRequest,
    remoteAddress: String,
  ) {
    val requestId = "req_${requestSeq.incrementAndGet()}"
    val future = CompletableFuture<HttpResponseData>()
    pendingHttp[requestId] = future

    val binary = HttpWsCodec.isLikelyBinary(request.headers["content-type"], request.body)
    val event = LinkedHashMap<String, Any?>(8).apply {
      put("requestId", requestId)
      put("method", request.method)
      put("path", request.path)
      put("query", request.query)
      put("headers", request.headers)
      put("remoteAddress", remoteAddress)
      if (binary) {
        put("body", "")
        put("bodyBase64", HttpWsCodec.encodeBase64(request.body))
      } else {
        put("body", String(request.body, Charsets.UTF_8))
      }
    }

    val requestOrigin = request.headers["origin"]
    try {
      listener.onHttpRequest(event)
      val response = future.get(HTTP_REQUEST_TIMEOUT_SECONDS, TimeUnit.SECONDS)
      val bytes = HttpWsCodec.formatHttpResponse(
        status = response.status,
        headers = response.headers,
        bodyBytes = response.bodyBytes,
        requestOrigin = requestOrigin,
      )
      val out = socket.getOutputStream()
      out.write(bytes)
      out.flush()
    } catch (_: TimeoutException) {
      writeSimpleJson(socket, 504, "Mobile host request handler timed out", requestOrigin)
    } catch (_: CancellationException) {
      writeSimpleJson(socket, 503, "Mobile host server stopped", requestOrigin)
    } catch (_: InterruptedException) {
      Thread.currentThread().interrupt()
      writeSimpleJson(socket, 503, "Mobile host request interrupted", requestOrigin)
    } catch (err: Throwable) {
      writeSimpleJson(socket, 500, err.message ?: "Mobile host request failed", requestOrigin)
    } finally {
      pendingHttp.remove(requestId)
    }
  }

  private fun handleWebSocket(
    socket: Socket,
    request: ParsedHttpRequest,
    remoteAddress: String,
  ) {
    val key = request.headers["sec-websocket-key"] ?: return
    val requestedProtocol = request.headers["sec-websocket-protocol"]
      ?.split(',')
      ?.firstOrNull()
      ?.trim()
      ?.takeIf { it.isNotEmpty() }

    val clientId = "ws_${clientSeq.incrementAndGet()}"
    val connection = WsClientConnection(clientId, socket)
    val admitted = synchronized(wsAdmissionLock) {
      if (!running || wsClients.size >= MAX_WS_CLIENTS) {
        false
      } else {
        wsClients[clientId] = connection
        true
      }
    }
    if (!admitted) {
      writeSimpleJson(
        socket = socket,
        status = 503,
        message = "WebSocket client limit reached ($MAX_WS_CLIENTS)",
        requestOrigin = request.headers["origin"],
      )
      return
    }

    try {
      val handshake = HttpWsCodec.formatWebSocketHandshakeResponse(key, protocol = requestedProtocol)
      val out = socket.getOutputStream()
      out.write(handshake)
      out.flush()
      socket.soTimeout = WS_READ_IDLE_TIMEOUT_MS
    } catch (_: Throwable) {
      wsClients.remove(clientId, connection)
      connection.closed = true
      runCatching { socket.close() }
      return
    }

    listener.onStatusChanged(getStatus())

    listener.onWsOpen(
      mapOf(
        "clientId" to clientId,
        "path" to request.path,
        "query" to request.query,
        "headers" to request.headers,
        "remoteAddress" to remoteAddress,
      ),
    )

    var closeCode = 1006
    var closeReason = ""
    var fragmentOpcode = -1
    var fragmentBuffer: ByteArrayOutputStream? = null

    try {
      val input = socket.getInputStream()
      while (running && !connection.closed && !socket.isClosed) {
        val frame = HttpWsCodec.readWebSocketFrame(input, maxPayloadBytes = MAX_WS_FRAME_BYTES) ?: break
        when (frame.opcode) {
          HttpWsCodec.WS_OPCODE_PING -> {
            connection.sendFrame(HttpWsCodec.WS_OPCODE_PONG, frame.payload)
          }
          HttpWsCodec.WS_OPCODE_PONG -> {
            // Keep-alive acknowledged.
          }
          HttpWsCodec.WS_OPCODE_CLOSE -> {
            val (parsedCode, parsedReason) = HttpWsCodec.parseClosePayload(frame.payload)
            closeCode = parsedCode
            closeReason = parsedReason
            connection.sendCloseOnce(parsedCode, parsedReason)
            break
          }
          HttpWsCodec.WS_OPCODE_TEXT, HttpWsCodec.WS_OPCODE_BINARY -> {
            if (frame.fin) {
              fragmentOpcode = -1
              fragmentBuffer = null
              emitWsData(clientId, frame.opcode, frame.payload)
            } else {
              fragmentOpcode = frame.opcode
              fragmentBuffer = ByteArrayOutputStream(frame.payload.size).apply {
                write(frame.payload)
              }
            }
          }
          HttpWsCodec.WS_OPCODE_CONTINUATION -> {
            val buffer = fragmentBuffer ?: continue
            if (buffer.size().toLong() + frame.payload.size.toLong() > MAX_WS_FRAME_BYTES.toLong()) {
              closeCode = 1009
              closeReason = "Message too big"
              connection.sendCloseOnce(closeCode, closeReason)
              break
            }
            buffer.write(frame.payload)
            if (frame.fin) {
              val assembled = buffer.toByteArray()
              val opcode = fragmentOpcode
              fragmentOpcode = -1
              fragmentBuffer = null
              emitWsData(clientId, opcode, assembled)
            }
          }
        }
      }
    } catch (_: IllegalArgumentException) {
      closeCode = 1009
      closeReason = "Message too big"
      connection.sendCloseOnce(closeCode, closeReason)
    } catch (_: SocketTimeoutException) {
      closeCode = 1001
      closeReason = "Idle timeout"
      connection.sendCloseOnce(closeCode, closeReason)
    } catch (_: Throwable) {
      if (closeCode == 1006 && !running) {
        closeCode = 1001
        closeReason = "Server stopped"
      }
    } finally {
      wsClients.remove(clientId, connection)
      connection.closed = true
      runCatching { socket.close() }
      listener.onWsClose(
        mapOf(
          "clientId" to clientId,
          "code" to closeCode,
          "reason" to closeReason,
        ),
      )
      listener.onStatusChanged(getStatus())
    }
  }

  private fun emitWsData(clientId: String, opcode: Int, payload: ByteArray) {
    val isBinary = opcode == HttpWsCodec.WS_OPCODE_BINARY
    val data = if (isBinary) {
      HttpWsCodec.encodeBase64(payload)
    } else {
      String(payload, Charsets.UTF_8)
    }
    listener.onWsMessage(
      mapOf(
        "clientId" to clientId,
        "data" to data,
        "text" to data,
        "isBinary" to isBinary,
      ),
    )
  }

  private fun writeSimpleJson(
    socket: Socket,
    status: Int,
    message: String,
    requestOrigin: String? = null,
  ) {
    val escaped = message.replace("\\", "\\\\").replace("\"", "\\\"")
    val body = """{"error":"$escaped"}""".toByteArray(Charsets.UTF_8)
    val response = HttpWsCodec.formatHttpResponse(
      status = status,
      headers = mapOf("Content-Type" to "application/json; charset=utf-8"),
      bodyBytes = body,
      requestOrigin = requestOrigin,
    )
    runCatching {
      val out = socket.getOutputStream()
      out.write(response)
      out.flush()
    }
  }
}
