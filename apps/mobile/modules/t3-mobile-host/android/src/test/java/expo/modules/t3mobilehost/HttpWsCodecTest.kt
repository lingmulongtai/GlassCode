package expo.modules.t3mobilehost

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.net.Socket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class HttpWsCodecTest {

  @Test
  fun computesRfc6455Section13AcceptKey() {
    val accept = HttpWsCodec.computeWebSocketAcceptKey("dGhlIHNhbXBsZSBub25jZQ==")
    assertEquals("s3pPLMBiTxaQ9kYGzzhZRbK+xOo=", accept)

    val handshake = String(
      HttpWsCodec.formatWebSocketHandshakeResponse("dGhlIHNhbXBsZSBub25jZQ=="),
      Charsets.US_ASCII,
    )
    assertTrue(handshake.startsWith("HTTP/1.1 101 Switching Protocols\r\n"))
    assertTrue(handshake.contains("Upgrade: websocket\r\n"))
    assertTrue(handshake.contains("Connection: Upgrade\r\n"))
    assertTrue(handshake.contains("Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\r\n"))
    assertTrue(handshake.endsWith("\r\n\r\n"))
  }

  @Test
  fun parsesHttpGetWithQueryAndCaseInsensitiveHeaders() {
    val raw = (
      "GET /api/environment/status?verbose=1&mode=full HTTP/1.1\r\n" +
        "Host: 192.168.1.42:3774\r\n" +
        "Authorization: Bearer test-token\r\n" +
        "X-T3-Orchestration-Protocol: 2\r\n" +
        "\r\n"
      ).toByteArray(Charsets.US_ASCII)

    val parsed = HttpWsCodec.parseHttpRequest(ByteArrayInputStream(raw))
    assertNotNull(parsed)
    parsed!!
    assertEquals("GET", parsed.method)
    assertEquals("/api/environment/status", parsed.path)
    assertEquals("verbose=1&mode=full", parsed.query)
    assertEquals("Bearer test-token", parsed.headers["authorization"])
    assertEquals("2", parsed.headers["x-t3-orchestration-protocol"])
    assertEquals(0, parsed.body.size)
    assertFalse(parsed.isWebSocketUpgrade)
  }

  @Test
  fun parsesHttpPostWithJsonAndFormBodies() {
    val jsonBody = """{"action":"tap","label":"送信"}""".toByteArray(Charsets.UTF_8)
    val jsonReq = (
      "POST /api/phone/tap HTTP/1.1\r\n" +
        "Content-Type: application/json\r\n" +
        "Content-Length: ${jsonBody.size}\r\n" +
        "\r\n"
      ).toByteArray(Charsets.US_ASCII) + jsonBody

    val parsedJson = HttpWsCodec.parseHttpRequest(ByteArrayInputStream(jsonReq))!!
    assertEquals("POST", parsedJson.method)
    assertEquals("/api/phone/tap", parsedJson.path)
    assertEquals("", parsedJson.query)
    assertEquals("""{"action":"tap","label":"送信"}""", String(parsedJson.body, Charsets.UTF_8))

    val formBody = "code=123456&device=Pixel+9".toByteArray(Charsets.UTF_8)
    val formReq = (
      "POST /api/auth/pair HTTP/1.1\r\n" +
        "Content-Type: application/x-www-form-urlencoded\r\n" +
        "Content-Length: ${formBody.size}\r\n" +
        "\r\n"
      ).toByteArray(Charsets.US_ASCII) + formBody

    val parsedForm = HttpWsCodec.parseHttpRequest(ByteArrayInputStream(formReq))!!
    assertEquals("code=123456&device=Pixel+9", String(parsedForm.body, Charsets.UTF_8))
  }

  @Test
  fun parsesEmptyStreamAsNullAndDetectsWebSocketUpgrade() {
    assertNull(HttpWsCodec.parseHttpRequest(ByteArrayInputStream(ByteArray(0))))

    val upgradeRaw = (
      "GET /ws?token=abc HTTP/1.1\r\n" +
        "Host: 100.64.0.12:3774\r\n" +
        "Upgrade: websocket\r\n" +
        "Connection: keep-alive, Upgrade\r\n" +
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
        "\r\n"
      ).toByteArray(Charsets.US_ASCII)

    val parsed = HttpWsCodec.parseHttpRequest(ByteArrayInputStream(upgradeRaw))!!
    assertTrue(parsed.isWebSocketUpgrade)
    assertEquals("/ws", parsed.path)
    assertEquals("token=abc", parsed.query)
  }

  @Test
  fun formatsHttpResponseWithSafeCorsAndBinaryPayload() {
    val binaryBody = byteArrayOf(0x00, 0x01, 0x7F, 0x80.toByte(), 0xFF.toByte())
    val noOriginFormatted = HttpWsCodec.formatHttpResponse(
      status = 200,
      headers = mapOf("Content-Type" to "application/octet-stream"),
      bodyBytes = binaryBody,
    )

    val delimiter = "\r\n\r\n".toByteArray(Charsets.US_ASCII)
    val splitIndex = findSubarray(noOriginFormatted, delimiter)
    assertTrue(splitIndex > 0)

    val noOriginHeaders = String(noOriginFormatted, 0, splitIndex, Charsets.US_ASCII)
    val bodyPart = noOriginFormatted.copyOfRange(splitIndex + delimiter.size, noOriginFormatted.size)

    assertTrue(noOriginHeaders.startsWith("HTTP/1.1 200 OK\r\n"))
    assertTrue(noOriginHeaders.contains("Content-Type: application/octet-stream\r\n"))
    assertFalse(noOriginHeaders.contains("Access-Control-Allow-Origin"))
    assertTrue(noOriginHeaders.contains("Connection: close\r\n"))
    assertTrue(noOriginHeaders.endsWith("Content-Length: ${binaryBody.size}"))
    assertArrayEquals(binaryBody, bodyPart)

    val allowedOrigins = listOf(
      "https://app.t3.codes",
      "http://localhost:5173",
      "http://127.0.0.1:3773",
      "http://[::1]:3773",
      "http://192.168.1.42:3773",
      "http://100.64.0.12:3774",
      "https://my-mac.tail1234.ts.net",
    )
    for (origin in allowedOrigins) {
      assertTrue("Expected allowed origin: $origin", HttpWsCodec.isAllowedCorsOrigin(origin))
      val formatted = String(
        HttpWsCodec.formatHttpResponse(
          status = 200,
          headers = mapOf("Content-Type" to "application/json"),
          bodyBytes = "{}".toByteArray(Charsets.UTF_8),
          requestOrigin = origin,
        ),
        Charsets.US_ASCII,
      )
      assertTrue(formatted.contains("Access-Control-Allow-Origin: $origin\r\n"))
      assertTrue(formatted.contains("Vary: Origin\r\n"))
      assertTrue(
        formatted.contains(
          "Access-Control-Allow-Headers: Authorization, Content-Type, x-t3-orchestration-protocol, DPoP\r\n",
        ),
      )
      assertTrue(
        formatted.contains(
          "Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS\r\n",
        ),
      )
    }

    val disallowedOrigins = listOf(
      "https://evil.example.com",
      "https://app.t3.codes.evil.com",
      "http://app.t3.codes",
      "https://app.t3.codes/path",
      "https://user@app.t3.codes",
      "file://",
      "null",
    )
    for (origin in disallowedOrigins) {
      assertFalse("Expected disallowed origin: $origin", HttpWsCodec.isAllowedCorsOrigin(origin))
      val formatted = String(
        HttpWsCodec.formatHttpResponse(
          status = 200,
          headers = mapOf(
            "Access-Control-Allow-Origin" to "*",
            "Access-Control-Allow-Credentials" to "true",
          ),
          bodyBytes = ByteArray(0),
          requestOrigin = origin,
        ),
        Charsets.US_ASCII,
      )
      assertFalse(formatted.contains("Access-Control-Allow-Origin"))
      assertFalse(formatted.contains("Access-Control-Allow-Credentials"))
    }

    // Never emit Access-Control-Allow-Credentials: true with wildcard or absent origin.
    val wildcardWithCreds = String(
      HttpWsCodec.formatHttpResponse(
        status = 200,
        headers = mapOf(
          "Access-Control-Allow-Origin" to "*",
          "Access-Control-Allow-Credentials" to "true",
        ),
        bodyBytes = ByteArray(0),
      ),
      Charsets.US_ASCII,
    )
    assertFalse(wildcardWithCreds.contains("Access-Control-Allow-Origin: *"))
    assertFalse(wildcardWithCreds.contains("Access-Control-Allow-Credentials: true"))
  }

  @Test
  fun parsesValidChunkedBodyAndRejectsMalformedOrAbusiveChunks() {
    val validChunked = (
      "POST /api/chunked HTTP/1.1\r\n" +
        "Transfer-Encoding: chunked\r\n\r\n" +
        "5;ext=1\r\nhello\r\n" +
        "6\r\n world\r\n" +
        "0\r\n\r\n"
      ).toByteArray(Charsets.US_ASCII)
    val parsed = HttpWsCodec.parseHttpRequest(ByteArrayInputStream(validChunked))!!
    assertEquals("hello world", String(parsed.body, Charsets.UTF_8))

    // Negative chunk size must be rejected.
    val negativeChunk = (
      "POST /api/chunked HTTP/1.1\r\n" +
        "Transfer-Encoding: chunked\r\n\r\n" +
        "-1\r\n"
      ).toByteArray(Charsets.US_ASCII)
    assertThrows(IllegalArgumentException::class.java) {
      HttpWsCodec.parseHttpRequest(ByteArrayInputStream(negativeChunk))
    }

    // 32-bit signed integer overflow (1 + 0x7fffffff wraps negative in 32-bit Int) must be rejected.
    val overflowChunk = (
      "POST /api/chunked HTTP/1.1\r\n" +
        "Transfer-Encoding: chunked\r\n\r\n" +
        "1\r\na\r\n" +
        "7fffffff\r\n"
      ).toByteArray(Charsets.US_ASCII)
    assertThrows(IllegalArgumentException::class.java) {
      HttpWsCodec.parseHttpRequest(ByteArrayInputStream(overflowChunk))
    }

    // Non-hex chunk sizes (plus sign, 0x prefix, invalid letters, oversized hex) must be rejected.
    val nonHexCases = listOf("+1\r\na\r\n0\r\n\r\n", "1g\r\n", "0x10\r\n", "123456789abcd\r\n")
    for (chunkPayload in nonHexCases) {
      val req = (
        "POST /api/chunked HTTP/1.1\r\n" +
          "Transfer-Encoding: chunked\r\n\r\n" +
          chunkPayload
        ).toByteArray(Charsets.US_ASCII)
      assertThrows(IllegalArgumentException::class.java) {
        HttpWsCodec.parseHttpRequest(ByteArrayInputStream(req))
      }
    }

    // Exceeding max chunk count cap must be rejected even if total bytes stay small.
    val manyChunks = StringBuilder("POST /api/chunked HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n")
    repeat(HttpWsCodec.MAX_CHUNKS_PER_REQUEST + 1) {
      manyChunks.append("1\r\na\r\n")
    }
    manyChunks.append("0\r\n\r\n")
    assertThrows(IllegalArgumentException::class.java) {
      HttpWsCodec.parseHttpRequest(ByteArrayInputStream(manyChunks.toString().toByteArray(Charsets.US_ASCII)))
    }

    // Invalid Content-Length values must also be rejected.
    val badContentLengths = listOf("-1", "+5", "5, 5", "999999999999")
    for (cl in badContentLengths) {
      val req = (
        "POST /api/body HTTP/1.1\r\n" +
          "Content-Length: $cl\r\n\r\n"
        ).toByteArray(Charsets.US_ASCII)
      assertThrows(IllegalArgumentException::class.java) {
        HttpWsCodec.parseHttpRequest(ByteArrayInputStream(req))
      }
    }
  }

  @Test
  fun decodesMaskedWebSocketFramesShortMediumUtf8CloseAndPing() {
    val shortPayload = "こんにちは GlassCode 🚀".toByteArray(Charsets.UTF_8)
    val shortMasked = buildMaskedClientFrame(
      opcode = HttpWsCodec.WS_OPCODE_TEXT,
      payload = shortPayload,
      mask = byteArrayOf(0x37, 0xFA.toByte(), 0x21, 0x3D),
    )
    val shortFrame = HttpWsCodec.readWebSocketFrame(ByteArrayInputStream(shortMasked))!!
    assertTrue(shortFrame.fin)
    assertTrue(shortFrame.masked)
    assertEquals(HttpWsCodec.WS_OPCODE_TEXT, shortFrame.opcode)
    assertEquals("こんにちは GlassCode 🚀", String(shortFrame.payload, Charsets.UTF_8))

    val mediumPayload = ByteArray(1500) { (it % 251).toByte() }
    val mediumMasked = buildMaskedClientFrame(
      opcode = HttpWsCodec.WS_OPCODE_BINARY,
      payload = mediumPayload,
      mask = byteArrayOf(0x11, 0x22, 0x33, 0x44),
    )
    val mediumFrame = HttpWsCodec.readWebSocketFrame(ByteArrayInputStream(mediumMasked))!!
    assertEquals(HttpWsCodec.WS_OPCODE_BINARY, mediumFrame.opcode)
    assertArrayEquals(mediumPayload, mediumFrame.payload)

    val pingPayload = "ping-1".toByteArray(Charsets.UTF_8)
    val pingFrame = HttpWsCodec.readWebSocketFrame(
      ByteArrayInputStream(
        buildMaskedClientFrame(
          opcode = HttpWsCodec.WS_OPCODE_PING,
          payload = pingPayload,
          mask = byteArrayOf(0x01, 0x02, 0x03, 0x04),
        ),
      ),
    )!!
    assertEquals(HttpWsCodec.WS_OPCODE_PING, pingFrame.opcode)
    assertArrayEquals(pingPayload, pingFrame.payload)

    val closePayload = byteArrayOf(0x03, 0xE8.toByte()) + "bye".toByteArray(Charsets.UTF_8)
    val closeFrame = HttpWsCodec.readWebSocketFrame(
      ByteArrayInputStream(
        buildMaskedClientFrame(
          opcode = HttpWsCodec.WS_OPCODE_CLOSE,
          payload = closePayload,
          mask = byteArrayOf(0xAA.toByte(), 0xBB.toByte(), 0xCC.toByte(), 0xDD.toByte()),
        ),
      ),
    )!!
    assertEquals(HttpWsCodec.WS_OPCODE_CLOSE, closeFrame.opcode)
    val (code, reason) = HttpWsCodec.parseClosePayload(closeFrame.payload)
    assertEquals(1000, code)
    assertEquals("bye", reason)
  }

  @Test
  fun roundTripsEncodedWebSocketFramesAcrossAllLengthTiers() {
    val payloads = listOf(
      "small".toByteArray(Charsets.UTF_8),
      ByteArray(4096) { (it * 7).toByte() },
      ByteArray(70_000) { (it * 13).toByte() },
    )
    for (payload in payloads) {
      val encoded = HttpWsCodec.encodeWebSocketFrame(HttpWsCodec.WS_OPCODE_BINARY, payload)
      val decoded = HttpWsCodec.readWebSocketFrame(ByteArrayInputStream(encoded))!!
      assertTrue(decoded.fin)
      assertFalse(decoded.masked)
      assertEquals(HttpWsCodec.WS_OPCODE_BINARY, decoded.opcode)
      assertArrayEquals(payload, decoded.payload)
    }
  }

  @Test
  fun classifiesTailscaleLanAndIgnoredIpv4Addresses() {
    assertEquals("tailscale", HttpWsCodec.classifyIpv4Address("100.64.0.1", "tun0"))
    assertEquals("tailscale", HttpWsCodec.classifyIpv4Address("100.101.202.5", "tailscale0"))
    assertEquals("tailscale", HttpWsCodec.classifyIpv4Address("100.127.255.254", "wlan0"))
    assertEquals("tailscale", HttpWsCodec.classifyIpv4Address("100.10.20.30", "utun4"))

    assertEquals("lan", HttpWsCodec.classifyIpv4Address("192.168.1.42", "wlan0"))
    assertEquals("lan", HttpWsCodec.classifyIpv4Address("10.0.0.15", "eth0"))
    assertEquals("lan", HttpWsCodec.classifyIpv4Address("172.16.4.9", "wlan0"))
    assertEquals("lan", HttpWsCodec.classifyIpv4Address("172.31.255.1", "wlan0"))

    assertNull(HttpWsCodec.classifyIpv4Address("127.0.0.1", "lo"))
    assertNull(HttpWsCodec.classifyIpv4Address("169.254.10.20", "wlan0"))
    assertNull(HttpWsCodec.classifyIpv4Address("172.32.0.1", "rmnet0"))
    assertNull(HttpWsCodec.classifyIpv4Address("8.8.8.8", "rmnet0"))
    assertNull(HttpWsCodec.classifyIpv4Address("::1", "lo"))
  }

  @Test
  fun servesHttpCorsPreflightHttpPostAndWebSocketEchoOverLoopback() {
    val openLatch = CountDownLatch(1)
    val closeLatch = CountDownLatch(1)
    val wsClientIdRef = AtomicReference<String>()
    lateinit var server: T3MobileHostServer

    server = T3MobileHostServer(
      object : T3MobileHostServer.Listener {
        override fun onHttpRequest(event: Map<String, Any?>) {
          val requestId = event["requestId"] as String
          val body = event["body"] as String
          server.respondHttp(
            requestId = requestId,
            status = 200,
            headers = mapOf("Content-Type" to "application/json"),
            bodyBytes = """{"echo":$body}""".toByteArray(Charsets.UTF_8),
          )
        }

        override fun onWsOpen(event: Map<String, Any?>) {
          wsClientIdRef.set(event["clientId"] as String)
          openLatch.countDown()
        }

        override fun onWsMessage(event: Map<String, Any?>) {
          val clientId = event["clientId"] as String
          val data = event["data"] as String
          server.sendWsMessage(clientId, "reply:$data", isBinary = false)
        }

        override fun onWsClose(event: Map<String, Any?>) {
          closeLatch.countDown()
        }

        override fun onStatusChanged(status: MobileHostServerStatusData) = Unit
      },
    )

    val started = server.start(0)
    assertTrue(started.running)
    assertTrue(started.port > 0)

    try {
      // 1a. OPTIONS preflight from allowed origin echoes that exact origin.
      Socket("127.0.0.1", started.port).use { sock ->
        sock.soTimeout = 3000
        sock.getOutputStream().write(
          (
            "OPTIONS /api/ping HTTP/1.1\r\n" +
              "Host: 127.0.0.1\r\n" +
              "Origin: http://localhost:5173\r\n\r\n"
            ).toByteArray(Charsets.US_ASCII),
        )
        sock.getOutputStream().flush()
        val responseText = String(sock.getInputStream().readBytes(), Charsets.US_ASCII)
        assertTrue(responseText.startsWith("HTTP/1.1 204 No Content\r\n"))
        assertTrue(responseText.contains("Access-Control-Allow-Origin: http://localhost:5173\r\n"))
        assertTrue(responseText.contains("Vary: Origin\r\n"))
      }

      // 1b. OPTIONS preflight from disallowed origin omits Access-Control-Allow-Origin.
      Socket("127.0.0.1", started.port).use { sock ->
        sock.soTimeout = 3000
        sock.getOutputStream().write(
          (
            "OPTIONS /api/ping HTTP/1.1\r\n" +
              "Host: 127.0.0.1\r\n" +
              "Origin: https://evil.example.com\r\n\r\n"
            ).toByteArray(Charsets.US_ASCII),
        )
        sock.getOutputStream().flush()
        val responseText = String(sock.getInputStream().readBytes(), Charsets.US_ASCII)
        assertTrue(responseText.startsWith("HTTP/1.1 204 No Content\r\n"))
        assertFalse(responseText.contains("Access-Control-Allow-Origin"))
      }

      // 2. HTTP POST round-trips through respondHttp.
      Socket("127.0.0.1", started.port).use { sock ->
        sock.soTimeout = 3000
        val payload = """{"ok":true}""".toByteArray(Charsets.UTF_8)
        sock.getOutputStream().write(
          (
            "POST /api/test?x=1 HTTP/1.1\r\n" +
              "Host: 127.0.0.1\r\n" +
              "Content-Length: ${payload.size}\r\n\r\n"
            ).toByteArray(Charsets.US_ASCII) + payload,
        )
        sock.getOutputStream().flush()
        val responseText = String(sock.getInputStream().readBytes(), Charsets.UTF_8)
        assertTrue(responseText.startsWith("HTTP/1.1 200 OK\r\n"))
        assertTrue(responseText.endsWith("""{"echo":{"ok":true}}"""))
      }

      // 3. WebSocket upgrade, Ping -> Pong, text echo, and close.
      Socket("127.0.0.1", started.port).use { sock ->
        sock.soTimeout = 3000
        val out = sock.getOutputStream()
        val input = sock.getInputStream()
        out.write(
          (
            "GET /ws HTTP/1.1\r\n" +
              "Host: 127.0.0.1\r\n" +
              "Upgrade: websocket\r\n" +
              "Connection: Upgrade\r\n" +
              "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
              "Sec-WebSocket-Version: 13\r\n\r\n"
            ).toByteArray(Charsets.US_ASCII),
        )
        out.flush()

        val handshakeHeader = ByteArrayOutputStream()
        var matched = 0
        while (matched < 4) {
          val b = input.read()
          assertTrue(b != -1)
          handshakeHeader.write(b)
          matched = when {
            matched == 0 && b == '\r'.code -> 1
            matched == 1 && b == '\n'.code -> 2
            matched == 2 && b == '\r'.code -> 3
            matched == 3 && b == '\n'.code -> 4
            b == '\r'.code -> 1
            else -> 0
          }
        }
        val handshakeText = String(handshakeHeader.toByteArray(), Charsets.US_ASCII)
        assertTrue(handshakeText.startsWith("HTTP/1.1 101 Switching Protocols\r\n"))
        assertTrue(handshakeText.contains("Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\r\n"))
        assertTrue(openLatch.await(3, TimeUnit.SECONDS))
        assertNotNull(wsClientIdRef.get())

        val pingPayload = "hb".toByteArray(Charsets.UTF_8)
        out.write(
          buildMaskedClientFrame(
            HttpWsCodec.WS_OPCODE_PING,
            pingPayload,
            byteArrayOf(1, 2, 3, 4),
          ),
        )
        out.flush()
        val pong = HttpWsCodec.readWebSocketFrame(input)!!
        assertEquals(HttpWsCodec.WS_OPCODE_PONG, pong.opcode)
        assertArrayEquals(pingPayload, pong.payload)

        out.write(
          buildMaskedClientFrame(
            HttpWsCodec.WS_OPCODE_TEXT,
            "hello".toByteArray(Charsets.UTF_8),
            byteArrayOf(5, 6, 7, 8),
          ),
        )
        out.flush()
        val reply = HttpWsCodec.readWebSocketFrame(input)!!
        assertEquals(HttpWsCodec.WS_OPCODE_TEXT, reply.opcode)
        assertEquals("reply:hello", String(reply.payload, Charsets.UTF_8))

        out.write(
          buildMaskedClientFrame(
            HttpWsCodec.WS_OPCODE_CLOSE,
            byteArrayOf(0x03, 0xE8.toByte()),
            byteArrayOf(9, 10, 11, 12),
          ),
        )
        out.flush()
        val closeReply = HttpWsCodec.readWebSocketFrame(input)!!
        assertEquals(HttpWsCodec.WS_OPCODE_CLOSE, closeReply.opcode)
      }
      assertTrue(closeLatch.await(3, TimeUnit.SECONDS))
    } finally {
      server.stop()
    }
  }

  @Test
  fun rejectsWebSocketUpgradesBeyondClientCapWith503() {
    val openLatch = CountDownLatch(T3MobileHostServer.MAX_WS_CLIENTS)
    val server = T3MobileHostServer(
      object : T3MobileHostServer.Listener {
        override fun onHttpRequest(event: Map<String, Any?>) = Unit
        override fun onWsOpen(event: Map<String, Any?>) {
          openLatch.countDown()
        }
        override fun onWsMessage(event: Map<String, Any?>) = Unit
        override fun onWsClose(event: Map<String, Any?>) = Unit
        override fun onStatusChanged(status: MobileHostServerStatusData) = Unit
      },
    )

    val started = server.start(0)
    assertTrue(started.running)
    val sockets = ArrayList<Socket>()
    try {
      val upgradeReq = (
        "GET /ws HTTP/1.1\r\n" +
          "Host: 127.0.0.1\r\n" +
          "Upgrade: websocket\r\n" +
          "Connection: Upgrade\r\n" +
          "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
          "Sec-WebSocket-Version: 13\r\n\r\n"
        ).toByteArray(Charsets.US_ASCII)

      repeat(T3MobileHostServer.MAX_WS_CLIENTS) {
        val sock = Socket("127.0.0.1", started.port)
        sock.soTimeout = 3000
        sockets.add(sock)
        sock.getOutputStream().write(upgradeReq)
        sock.getOutputStream().flush()
        val header = readHttpHeader(sock.getInputStream())
        assertTrue(header.startsWith("HTTP/1.1 101 Switching Protocols\r\n"))
      }
      assertTrue(openLatch.await(3, TimeUnit.SECONDS))

      // Excess connection must be rejected with HTTP 503 before upgrading.
      Socket("127.0.0.1", started.port).use { excess ->
        excess.soTimeout = 3000
        excess.getOutputStream().write(upgradeReq)
        excess.getOutputStream().flush()
        val response = String(excess.getInputStream().readBytes(), Charsets.US_ASCII)
        assertTrue(response.startsWith("HTTP/1.1 503 Service Unavailable\r\n"))
      }
    } finally {
      for (sock in sockets) {
        runCatching { sock.close() }
      }
      server.stop()
    }
  }

  private fun readHttpHeader(input: java.io.InputStream): String {
    val header = ByteArrayOutputStream()
    var matched = 0
    while (matched < 4) {
      val b = input.read()
      assertTrue(b != -1)
      header.write(b)
      matched = when {
        matched == 0 && b == '\r'.code -> 1
        matched == 1 && b == '\n'.code -> 2
        matched == 2 && b == '\r'.code -> 3
        matched == 3 && b == '\n'.code -> 4
        b == '\r'.code -> 1
        else -> 0
      }
    }
    return String(header.toByteArray(), Charsets.US_ASCII)
  }

  private fun buildMaskedClientFrame(
    opcode: Int,
    payload: ByteArray,
    mask: ByteArray,
  ): ByteArray {
    val out = ByteArrayOutputStream()
    out.write(0x80 or (opcode and 0x0F))
    when {
      payload.size < 126 -> out.write(0x80 or payload.size)
      payload.size <= 65535 -> {
        out.write(0x80 or 126)
        out.write((payload.size ushr 8) and 0xFF)
        out.write(payload.size and 0xFF)
      }
      else -> {
        out.write(0x80 or 127)
        val len = payload.size.toLong()
        for (i in 0 until 8) {
          out.write(((len ushr ((7 - i) * 8)) and 0xFFL).toInt())
        }
      }
    }
    out.write(mask)
    for (i in payload.indices) {
      out.write((payload[i].toInt() xor mask[i % 4].toInt()) and 0xFF)
    }
    return out.toByteArray()
  }

  private fun findSubarray(haystack: ByteArray, needle: ByteArray): Int {
    outer@ for (i in 0..(haystack.size - needle.size)) {
      for (j in needle.indices) {
        if (haystack[i + j] != needle[j]) continue@outer
      }
      return i
    }
    return -1
  }
}
