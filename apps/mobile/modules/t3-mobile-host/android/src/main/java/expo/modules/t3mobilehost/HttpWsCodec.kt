package expo.modules.t3mobilehost

import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.InputStream
import java.net.URI
import java.security.MessageDigest
import java.util.Locale

data class ParsedHttpRequest(
  val method: String,
  val rawTarget: String,
  val path: String,
  val query: String,
  val httpVersion: String,
  val headers: Map<String, String>,
  val body: ByteArray,
) {
  val isWebSocketUpgrade: Boolean
    get() =
      headers["upgrade"]?.equals("websocket", ignoreCase = true) == true &&
        headers["connection"]?.lowercase(Locale.ROOT)?.contains("upgrade") == true &&
        !headers["sec-websocket-key"].isNullOrBlank()

  override fun equals(other: Any?): Boolean {
    if (this === other) return true
    if (other !is ParsedHttpRequest) return false
    return method == other.method &&
      rawTarget == other.rawTarget &&
      path == other.path &&
      query == other.query &&
      httpVersion == other.httpVersion &&
      headers == other.headers &&
      body.contentEquals(other.body)
  }

  override fun hashCode(): Int {
    var result = method.hashCode()
    result = 31 * result + rawTarget.hashCode()
    result = 31 * result + path.hashCode()
    result = 31 * result + query.hashCode()
    result = 31 * result + httpVersion.hashCode()
    result = 31 * result + headers.hashCode()
    result = 31 * result + body.contentHashCode()
    return result
  }
}

data class WsFrame(
  val fin: Boolean,
  val opcode: Int,
  val masked: Boolean,
  val payload: ByteArray,
) {
  override fun equals(other: Any?): Boolean {
    if (this === other) return true
    if (other !is WsFrame) return false
    return fin == other.fin &&
      opcode == other.opcode &&
      masked == other.masked &&
      payload.contentEquals(other.payload)
  }

  override fun hashCode(): Int {
    var result = fin.hashCode()
    result = 31 * result + opcode
    result = 31 * result + masked.hashCode()
    result = 31 * result + payload.contentHashCode()
    return result
  }
}

object HttpWsCodec {
  const val WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
  const val WS_OPCODE_CONTINUATION = 0x0
  const val WS_OPCODE_TEXT = 0x1
  const val WS_OPCODE_BINARY = 0x2
  const val WS_OPCODE_CLOSE = 0x8
  const val WS_OPCODE_PING = 0x9
  const val WS_OPCODE_PONG = 0xA

  const val DEFAULT_MAX_BODY_BYTES = 8 * 1024 * 1024
  const val DEFAULT_MAX_WS_PAYLOAD_BYTES = 16 * 1024 * 1024
  const val MAX_CHUNKS_PER_REQUEST = 4096
  private const val MAX_HEADER_BYTES = 64 * 1024

  private const val BASE64_ALPHABET =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

  private val BASE64_DECODE_TABLE: IntArray = IntArray(128) { -1 }.apply {
    for (index in BASE64_ALPHABET.indices) {
      this[BASE64_ALPHABET[index].code] = index
    }
  }

  private val DEFAULT_CORS_HEADERS: List<Pair<String, String>> = listOf(
    "Access-Control-Allow-Headers" to "Authorization, Content-Type, x-t3-orchestration-protocol, DPoP",
    "Access-Control-Allow-Methods" to "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  )

  fun isAllowedCorsOrigin(origin: String?): Boolean {
    val trimmed = origin?.trim() ?: return false
    if (trimmed.isEmpty() || trimmed.any { it == '\r' || it == '\n' || it.isWhitespace() }) {
      return false
    }
    val uri = runCatching { URI(trimmed) }.getOrNull() ?: return false
    val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return false
    if (scheme != "http" && scheme != "https") return false
    if (
      uri.rawUserInfo != null ||
      !uri.rawPath.isNullOrEmpty() ||
      uri.rawQuery != null ||
      uri.rawFragment != null
    ) {
      return false
    }
    val port = uri.port
    if (port != -1 && port !in 1..65535) return false
    val host = uri.host?.lowercase(Locale.ROOT)?.takeIf { it.isNotEmpty() } ?: return false

    if (scheme == "https" && host == "app.t3.codes") return true
    if (host == "localhost" || host == "127.0.0.1" || host == "[::1]") return true
    if (classifyIpv4Address(host, "") != null) return true
    if (
      (host.endsWith(".ts.net") && host.length > ".ts.net".length) ||
      (host.endsWith(".local") && host.length > ".local".length)
    ) {
      return isValidDomainHost(host)
    }
    return false
  }

  fun parseHttpRequest(
    input: InputStream,
    maxBodyBytes: Int = DEFAULT_MAX_BODY_BYTES,
  ): ParsedHttpRequest? {
    val headerBudget = IntArray(1)
    var requestLine = readAsciiLine(input, headerBudget) ?: return null
    while (requestLine.isEmpty()) {
      requestLine = readAsciiLine(input, headerBudget) ?: return null
    }

    val parts = requestLine.split(' ')
    require(parts.size >= 3 && parts[0].isNotBlank() && parts[1].isNotBlank()) {
      "Malformed HTTP request line: $requestLine"
    }

    val method = parts[0].uppercase(Locale.ROOT)
    val rawTarget = parts[1]
    val httpVersion = parts[2]

    val queryIndex = rawTarget.indexOf('?')
    val path = if (queryIndex >= 0) {
      rawTarget.substring(0, queryIndex).ifEmpty { "/" }
    } else {
      rawTarget.ifEmpty { "/" }
    }
    val query = if (queryIndex >= 0) rawTarget.substring(queryIndex + 1) else ""

    val headers = LinkedHashMap<String, String>()
    while (true) {
      val line = readAsciiLine(input, headerBudget) ?: break
      if (line.isEmpty()) break
      val colon = line.indexOf(':')
      if (colon <= 0) continue
      val key = line.substring(0, colon).trim().lowercase(Locale.ROOT)
      val value = line.substring(colon + 1).trim()
      val existing = headers[key]
      headers[key] = if (existing == null) {
        value
      } else if (key == "cookie") {
        "$existing; $value"
      } else {
        "$existing, $value"
      }
    }

    val transferEncoding = headers["transfer-encoding"]?.lowercase(Locale.ROOT)
    val body = when {
      transferEncoding?.contains("chunked") == true -> readChunkedBody(input, maxBodyBytes)
      headers["content-length"] != null -> {
        val rawLength = headers["content-length"]!!.trim()
        require(rawLength.isNotEmpty() && rawLength.all { it in '0'..'9' }) {
          "Invalid Content-Length: $rawLength"
        }
        val length = rawLength.toLongOrNull()
          ?: throw IllegalArgumentException("Invalid Content-Length: $rawLength")
        require(length in 0L..maxBodyBytes.toLong()) {
          "HTTP body exceeds maximum size ($length > $maxBodyBytes)"
        }
        if (length == 0L) ByteArray(0) else readExactly(input, length.toInt())
      }
      else -> ByteArray(0)
    }

    return ParsedHttpRequest(
      method = method,
      rawTarget = rawTarget,
      path = path,
      query = query,
      httpVersion = httpVersion,
      headers = headers,
      body = body,
    )
  }

  fun formatHttpResponse(
    status: Int,
    headers: Map<String, String>,
    bodyBytes: ByteArray,
    requestOrigin: String? = null,
  ): ByteArray {
    val reason = reasonPhrase(status)
    val out = ByteArrayOutputStream(256 + bodyBytes.size)
    val seenLower = HashSet<String>()

    fun writeLine(text: String) {
      out.write(text.toByteArray(Charsets.US_ASCII))
      out.write('\r'.code)
      out.write('\n'.code)
    }

    val sanitizedRequestOrigin = requestOrigin?.let(::sanitizeHeaderValue)?.trim()?.takeIf { it.isNotEmpty() }
    val explicitOrigin = headers.entries
      .firstOrNull { sanitizeHeaderToken(it.key).equals("access-control-allow-origin", ignoreCase = true) }
      ?.value
      ?.let(::sanitizeHeaderValue)
      ?.trim()
      ?.takeIf { it.isNotEmpty() }

    val resolvedCorsOrigin: String?
    val reflectedOrigin: Boolean
    if (explicitOrigin != null) {
      if (explicitOrigin == "*") {
        if (sanitizedRequestOrigin != null && isAllowedCorsOrigin(sanitizedRequestOrigin)) {
          resolvedCorsOrigin = sanitizedRequestOrigin
          reflectedOrigin = true
        } else {
          resolvedCorsOrigin = null
          reflectedOrigin = false
        }
      } else {
        resolvedCorsOrigin = explicitOrigin
        reflectedOrigin = false
      }
    } else if (sanitizedRequestOrigin != null && isAllowedCorsOrigin(sanitizedRequestOrigin)) {
      resolvedCorsOrigin = sanitizedRequestOrigin
      reflectedOrigin = true
    } else {
      resolvedCorsOrigin = null
      reflectedOrigin = false
    }

    writeLine("HTTP/1.1 $status $reason")

    var existingVary: String? = null
    for ((rawKey, rawValue) in headers) {
      val key = sanitizeHeaderToken(rawKey)
      if (key.isEmpty()) continue
      val lower = key.lowercase(Locale.ROOT)
      if (lower == "content-length" || lower == "access-control-allow-origin") continue
      val cleanValue = sanitizeHeaderValue(rawValue)
      // Never emit Access-Control-Allow-Credentials: true with wildcard or absent CORS origin.
      if (
        lower == "access-control-allow-credentials" &&
        cleanValue.trim().equals("true", ignoreCase = true) &&
        (resolvedCorsOrigin == null || resolvedCorsOrigin == "*")
      ) {
        continue
      }
      if (lower == "vary") {
        existingVary = if (existingVary == null) cleanValue else "$existingVary, $cleanValue"
        continue
      }
      seenLower.add(lower)
      writeLine("$key: $cleanValue")
    }

    if (resolvedCorsOrigin != null) {
      seenLower.add("access-control-allow-origin")
      writeLine("Access-Control-Allow-Origin: $resolvedCorsOrigin")
      for ((corsKey, corsValue) in DEFAULT_CORS_HEADERS) {
        val lower = corsKey.lowercase(Locale.ROOT)
        if (seenLower.add(lower)) {
          writeLine("$corsKey: $corsValue")
        }
      }
    }

    if (reflectedOrigin) {
      val varyTokens = existingVary
        ?.split(',')
        ?.map { it.trim() }
        ?.filter { it.isNotEmpty() }
        .orEmpty()
      val hasOrigin = varyTokens.any { it.equals("origin", ignoreCase = true) }
      val finalVary = when {
        varyTokens.isEmpty() -> "Origin"
        hasOrigin -> varyTokens.joinToString(", ")
        else -> (varyTokens + "Origin").joinToString(", ")
      }
      writeLine("Vary: $finalVary")
    } else if (existingVary != null) {
      writeLine("Vary: $existingVary")
    }

    if (seenLower.add("connection")) {
      writeLine("Connection: close")
    }
    writeLine("Content-Length: ${bodyBytes.size}")
    writeLine("")
    if (bodyBytes.isNotEmpty()) {
      out.write(bodyBytes)
    }
    return out.toByteArray()
  }

  fun computeWebSocketAcceptKey(secWebSocketKey: String): String {
    val combined = "${secWebSocketKey.trim()}$WS_GUID".toByteArray(Charsets.US_ASCII)
    val sha1 = MessageDigest.getInstance("SHA-1").digest(combined)
    return encodeBase64(sha1)
  }

  fun formatWebSocketHandshakeResponse(
    secWebSocketKey: String,
    protocol: String? = null,
  ): ByteArray {
    val accept = computeWebSocketAcceptKey(secWebSocketKey)
    val sb = StringBuilder(256)
      .append("HTTP/1.1 101 Switching Protocols\r\n")
      .append("Upgrade: websocket\r\n")
      .append("Connection: Upgrade\r\n")
      .append("Sec-WebSocket-Accept: ").append(accept).append("\r\n")
    val cleanProtocol = protocol?.let(::sanitizeHeaderValue)?.takeIf { it.isNotEmpty() }
    if (cleanProtocol != null) {
      sb.append("Sec-WebSocket-Protocol: ").append(cleanProtocol).append("\r\n")
    }
    sb.append("\r\n")
    return sb.toString().toByteArray(Charsets.US_ASCII)
  }

  fun readWebSocketFrame(
    input: InputStream,
    maxPayloadBytes: Int = DEFAULT_MAX_WS_PAYLOAD_BYTES,
  ): WsFrame? {
    val b0 = input.read()
    if (b0 == -1) return null
    val b1 = input.read()
    if (b1 == -1) return null

    val fin = (b0 and 0x80) != 0
    val opcode = b0 and 0x0F
    val masked = (b1 and 0x80) != 0
    val len7 = b1 and 0x7F

    val payloadLength: Long = when {
      len7 < 126 -> len7.toLong()
      len7 == 126 -> {
        val ext = readExactly(input, 2)
        (((ext[0].toInt() and 0xFF) shl 8) or (ext[1].toInt() and 0xFF)).toLong()
      }
      else -> {
        val ext = readExactly(input, 8)
        var length = 0L
        for (i in 0 until 8) {
          length = (length shl 8) or (ext[i].toLong() and 0xFFL)
        }
        require(length >= 0L) { "Invalid 64-bit WebSocket payload length" }
        length
      }
    }

    require(payloadLength <= maxPayloadBytes.toLong()) {
      "WebSocket payload exceeds maximum size ($payloadLength > $maxPayloadBytes)"
    }

    val maskKey = if (masked) readExactly(input, 4) else null
    val payload = if (payloadLength == 0L) {
      ByteArray(0)
    } else {
      readExactly(input, payloadLength.toInt())
    }

    if (maskKey != null) {
      for (i in payload.indices) {
        payload[i] = (payload[i].toInt() xor maskKey[i and 3].toInt()).toByte()
      }
    }

    return WsFrame(
      fin = fin,
      opcode = opcode,
      masked = masked,
      payload = payload,
    )
  }

  fun encodeWebSocketFrame(
    opcode: Int,
    payload: ByteArray,
    fin: Boolean = true,
  ): ByteArray {
    val size = payload.size
    val headerSize = when {
      size < 126 -> 2
      size <= 65535 -> 4
      else -> 10
    }
    val frame = ByteArray(headerSize + size)
    frame[0] = ((if (fin) 0x80 else 0x00) or (opcode and 0x0F)).toByte()
    when {
      size < 126 -> {
        frame[1] = size.toByte()
      }
      size <= 65535 -> {
        frame[1] = 126.toByte()
        frame[2] = ((size ushr 8) and 0xFF).toByte()
        frame[3] = (size and 0xFF).toByte()
      }
      else -> {
        frame[1] = 127.toByte()
        val len64 = size.toLong()
        for (i in 0 until 8) {
          frame[2 + i] = ((len64 ushr ((7 - i) * 8)) and 0xFFL).toByte()
        }
      }
    }
    if (size > 0) {
      System.arraycopy(payload, 0, frame, headerSize, size)
    }
    return frame
  }

  fun encodeCloseFrame(code: Int = 1000, reason: String = ""): ByteArray {
    val reasonBytes = reason.toByteArray(Charsets.UTF_8)
    val maxReasonLen = minOf(reasonBytes.size, 123)
    val payload = ByteArray(2 + maxReasonLen)
    payload[0] = ((code ushr 8) and 0xFF).toByte()
    payload[1] = (code and 0xFF).toByte()
    if (maxReasonLen > 0) {
      System.arraycopy(reasonBytes, 0, payload, 2, maxReasonLen)
    }
    return encodeWebSocketFrame(WS_OPCODE_CLOSE, payload)
  }

  fun parseClosePayload(payload: ByteArray): Pair<Int, String> {
    if (payload.size < 2) return 1005 to ""
    val code = ((payload[0].toInt() and 0xFF) shl 8) or (payload[1].toInt() and 0xFF)
    val reason = if (payload.size > 2) {
      String(payload, 2, payload.size - 2, Charsets.UTF_8)
    } else {
      ""
    }
    return code to reason
  }

  fun classifyIpv4Address(ip: String, interfaceName: String): String? {
    val trimmed = ip.trim()
    val octets = trimmed.split('.')
    if (octets.size != 4) return null
    val a = octets[0].toIntOrNull() ?: return null
    val b = octets[1].toIntOrNull() ?: return null
    val c = octets[2].toIntOrNull() ?: return null
    val d = octets[3].toIntOrNull() ?: return null
    if (a !in 0..255 || b !in 0..255 || c !in 0..255 || d !in 0..255) return null

    if (a == 127 || a == 0 || (a == 169 && b == 254) || a >= 224) {
      return null
    }

    val iface = interfaceName.trim().lowercase(Locale.ROOT)
    val isTailscaleIface =
      iface.startsWith("tun") || iface.startsWith("utun") || iface.contains("tailscale")

    if ((a == 100 && b in 64..127) || (isTailscaleIface && a == 100)) {
      return "tailscale"
    }

    if ((a == 192 && b == 168) || a == 10 || (a == 172 && b in 16..31)) {
      return "lan"
    }

    return null
  }

  // Pure RFC 4648 Base64 codec to keep HttpWsCodec independent of android.util.Base64 and API 26 java.util.Base64.
  fun encodeBase64(bytes: ByteArray): String {
    if (bytes.isEmpty()) return ""
    val out = StringBuilder(((bytes.size + 2) / 3) * 4)
    var i = 0
    while (i < bytes.size) {
      val b0 = bytes[i].toInt() and 0xFF
      val hasB1 = i + 1 < bytes.size
      val hasB2 = i + 2 < bytes.size
      val b1 = if (hasB1) bytes[i + 1].toInt() and 0xFF else 0
      val b2 = if (hasB2) bytes[i + 2].toInt() and 0xFF else 0

      out.append(BASE64_ALPHABET[b0 ushr 2])
      out.append(BASE64_ALPHABET[((b0 and 0x03) shl 4) or (b1 ushr 4)])
      out.append(if (hasB1) BASE64_ALPHABET[((b1 and 0x0F) shl 2) or (b2 ushr 6)] else '=')
      out.append(if (hasB2) BASE64_ALPHABET[b2 and 0x3F] else '=')
      i += 3
    }
    return out.toString()
  }

  fun decodeBase64(input: String): ByteArray {
    if (input.isEmpty()) return ByteArray(0)
    val out = ByteArrayOutputStream((input.length * 3) / 4)
    var buffer = 0
    var bits = 0
    for (ch in input) {
      if (ch == '=') break
      val code = ch.code
      if (code >= 128) continue
      val value = BASE64_DECODE_TABLE[code]
      if (value < 0) continue
      buffer = (buffer shl 6) or value
      bits += 6
      if (bits >= 8) {
        bits -= 8
        out.write((buffer ushr bits) and 0xFF)
      }
    }
    return out.toByteArray()
  }

  fun isLikelyBinary(contentType: String?, body: ByteArray): Boolean {
    if (body.isEmpty()) return false
    val lower = contentType?.lowercase(Locale.ROOT).orEmpty()
    if (
      lower.startsWith("image/") ||
      lower.startsWith("video/") ||
      lower.startsWith("audio/") ||
      lower.startsWith("application/octet-stream") ||
      lower.startsWith("multipart/form-data") ||
      lower.startsWith("application/pdf") ||
      lower.startsWith("application/zip")
    ) {
      return true
    }
    val sampleLimit = minOf(body.size, 4096)
    for (i in 0 until sampleLimit) {
      if (body[i].toInt() == 0) return true
    }
    return false
  }

  private fun readAsciiLine(input: InputStream, totalRead: IntArray): String? {
    val line = ByteArrayOutputStream(128)
    var sawAny = false
    while (true) {
      val b = input.read()
      if (b == -1) {
        return if (!sawAny) null else String(line.toByteArray(), Charsets.ISO_8859_1)
      }
      sawAny = true
      totalRead[0] += 1
      require(totalRead[0] <= MAX_HEADER_BYTES) {
        "HTTP headers exceed maximum size ($MAX_HEADER_BYTES bytes)"
      }
      if (b == '\n'.code) {
        val bytes = line.toByteArray()
        val end = if (bytes.isNotEmpty() && bytes[bytes.lastIndex] == '\r'.code.toByte()) {
          bytes.size - 1
        } else {
          bytes.size
        }
        return String(bytes, 0, end, Charsets.ISO_8859_1)
      }
      line.write(b)
    }
  }

  private fun readChunkedBody(input: InputStream, maxBodyBytes: Int): ByteArray {
    val out = ByteArrayOutputStream()
    val lineBudget = IntArray(1)
    var chunkCount = 0
    while (true) {
      val sizeLine = readAsciiLine(input, lineBudget)
        ?: throw EOFException("Unexpected EOF while reading chunk size")
      val hex = sizeLine.substringBefore(';').trim()
      require(
        hex.isNotEmpty() &&
          hex.length <= 12 &&
          hex.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' },
      ) {
        "Invalid chunk size: $sizeLine"
      }
      val chunkSize = hex.toLongOrNull(16)
        ?: throw IllegalArgumentException("Invalid chunk size: $sizeLine")
      require(chunkSize >= 0L) { "Negative chunk size: $chunkSize" }
      if (chunkSize == 0L) {
        while (true) {
          val trailer = readAsciiLine(input, lineBudget) ?: break
          if (trailer.isEmpty()) break
        }
        break
      }
      chunkCount += 1
      require(chunkCount <= MAX_CHUNKS_PER_REQUEST) {
        "Chunked HTTP body exceeds maximum chunk count ($MAX_CHUNKS_PER_REQUEST)"
      }
      require(out.size().toLong() + chunkSize <= maxBodyBytes.toLong()) {
        "Chunked HTTP body exceeds maximum size ($maxBodyBytes)"
      }
      val chunk = readExactly(input, chunkSize.toInt())
      out.write(chunk)
      val terminator = readAsciiLine(input, lineBudget)
        ?: throw EOFException("Unexpected EOF while reading chunk terminator")
      require(terminator.isEmpty()) { "Malformed chunk terminator" }
    }
    return out.toByteArray()
  }

  private fun isValidDomainHost(host: String): Boolean {
    if (host.startsWith('.') || host.endsWith('.') || host.contains("..")) return false
    return host.split('.').all { label ->
      label.isNotEmpty() &&
        !label.startsWith('-') &&
        !label.endsWith('-') &&
        label.all { it in 'a'..'z' || it in '0'..'9' || it == '-' }
    }
  }

  private fun readExactly(input: InputStream, length: Int): ByteArray {
    val buffer = ByteArray(length)
    var offset = 0
    while (offset < length) {
      val read = input.read(buffer, offset, length - offset)
      if (read == -1) {
        throw EOFException("Unexpected EOF after $offset of $length bytes")
      }
      offset += read
    }
    return buffer
  }

  private fun sanitizeHeaderToken(token: String): String =
    token.trim().replace("\r", "").replace("\n", "").replace(":", "")

  private fun sanitizeHeaderValue(value: String): String =
    value.replace("\r", "").replace("\n", "")

  private fun reasonPhrase(status: Int): String = when (status) {
    101 -> "Switching Protocols"
    200 -> "OK"
    201 -> "Created"
    202 -> "Accepted"
    204 -> "No Content"
    301 -> "Moved Permanently"
    302 -> "Found"
    304 -> "Not Modified"
    400 -> "Bad Request"
    401 -> "Unauthorized"
    403 -> "Forbidden"
    404 -> "Not Found"
    405 -> "Method Not Allowed"
    408 -> "Request Timeout"
    409 -> "Conflict"
    413 -> "Payload Too Large"
    415 -> "Unsupported Media Type"
    422 -> "Unprocessable Entity"
    426 -> "Upgrade Required"
    429 -> "Too Many Requests"
    500 -> "Internal Server Error"
    502 -> "Bad Gateway"
    503 -> "Service Unavailable"
    504 -> "Gateway Timeout"
    else -> if (status in 200..299) "OK" else "Error"
  }
}
