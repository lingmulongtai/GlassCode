package expo.modules.t3nativecontrols

import java.io.BufferedReader
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileOutputStream
import java.io.InputStreamReader
import java.net.InetAddress
import java.net.ServerSocket
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.CopyOnWriteArrayList
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class T3FileTransferAndPptxTest {
  @Test
  fun extractsOrderedSlidesNotesAndReferencedImagesWhileSkippingVideoAndUnreferencedMedia() {
    val tempRoot = Files.createTempDirectory("t3-pptx-extract-test").toFile()
    try {
      val pptxFile = File(tempRoot, "deck.pptx")
      val outDir = File(tempRoot, "out")

      val samplePng = byteArrayOf(
        0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
        0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
        0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x03,
      )
      val fakeVideo = ByteArray(1024) { 0x42 }
      val unusedImage = ByteArray(512) { 0x11 }

      writeZip(
        pptxFile,
        listOf(
          "ppt/presentation.xml" to """
            <?xml version="1.0" encoding="UTF-8"?>
            <p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
              <p:sldIdLst>
                <p:sldId id="256" r:id="rId2"/>
                <p:sldId id="257" r:id="rId1"/>
              </p:sldIdLst>
            </p:presentation>
          """.trimIndent().toByteArray(StandardCharsets.UTF_8),
          "ppt/_rels/presentation.xml.rels" to """
            <?xml version="1.0" encoding="UTF-8"?>
            <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
              <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
              <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>
            </Relationships>
          """.trimIndent().toByteArray(StandardCharsets.UTF_8),
          "ppt/slides/slide2.xml" to """
            <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                   xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
                   xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
              <p:cSld><p:spTree>
                <p:pic><p:blipFill><a:blip r:embed="rIdImg"/></p:blipFill></p:pic>
              </p:spTree></p:cSld>
            </p:sld>
          """.trimIndent().toByteArray(StandardCharsets.UTF_8),
          "ppt/slides/_rels/slide2.xml.rels" to """
            <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
              <Relationship Id="rIdImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/Chart.PNG"/>
              <Relationship Id="rIdVid" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/video" Target="../media/demo.mp4"/>
              <Relationship Id="rIdNote" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide2.xml"/>
            </Relationships>
          """.trimIndent().toByteArray(StandardCharsets.UTF_8),
          "ppt/slides/slide1.xml" to """
            <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
              <p:cSld><p:spTree/></p:cSld>
            </p:sld>
          """.trimIndent().toByteArray(StandardCharsets.UTF_8),
          "ppt/notesSlides/notesSlide2.xml" to """
            <p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                     xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
              <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Speaker note</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
            </p:notes>
          """.trimIndent().toByteArray(StandardCharsets.UTF_8),
          "ppt/media/Chart.PNG" to samplePng,
          "ppt/media/demo.mp4" to fakeVideo,
          "ppt/media/unused.jpg" to unusedImage,
        ),
      )

      val result = T3PptxExtractor.extractPptxPackageFromFile(
        zipFile = pptxFile,
        outputDir = outDir,
        maxSlides = 200,
        maxImageDim = 1600,
        imageWriter = T3PptxExtractor.plainStreamImageWriter,
      )

      assertFalse(result.encrypted)
      val slideKeys = result.xmlEntries.keys.filter { it.startsWith("ppt/slides/slide") }
      assertEquals(listOf("ppt/slides/slide2.xml", "ppt/slides/slide1.xml"), slideKeys)
      assertTrue(result.xmlEntries.containsKey("ppt/presentation.xml"))
      assertTrue(result.xmlEntries.containsKey("ppt/_rels/presentation.xml.rels"))
      assertTrue(result.xmlEntries.containsKey("ppt/slides/_rels/slide2.xml.rels"))
      assertTrue(result.xmlEntries.containsKey("ppt/notesslides/notesslide2.xml"))

      assertEquals(1, result.mediaEntries.size)
      val chartMedia = result.mediaEntries["ppt/media/chart.png"]
      assertNotNull(chartMedia)
      assertEquals("image/png", chartMedia!!.mimeType)
      assertTrue(chartMedia.uri.startsWith("file:"))
      val extractedFile = resolveLocalFile(chartMedia.uri)
      assertTrue(extractedFile.isFile)
      assertEquals(samplePng.size.toLong(), extractedFile.length())

      assertNull(result.mediaEntries["ppt/media/demo.mp4"])
      assertNull(result.mediaEntries["ppt/media/unused.jpg"])
      val videoCatalog = result.embeddedMedia["ppt/media/demo.mp4"]
      assertNotNull(videoCatalog)
      assertEquals("ppt/media/demo.mp4", videoCatalog!!.entryPath)
      assertEquals("video/mp4", videoCatalog.mimeType)
      assertEquals(fakeVideo.size.toLong(), videoCatalog.sizeBytes)
      assertEquals(1, outDir.listFiles()?.size ?: 0)
    } finally {
      tempRoot.deleteRecursively()
    }
  }

  @Test
  fun extractsLayoutsMastersThemesSvgImagesAndStreamsEmbeddedVideoOnDemand() {
    val tempRoot = Files.createTempDirectory("t3-pptx-full-extract-test").toFile()
    try {
      val pptxFile = File(tempRoot, "rich.pptx")
      val outDir = File(tempRoot, "out")
      val svgBytes = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 10 10\"/>"
        .toByteArray(StandardCharsets.UTF_8)
      val masterPng = byteArrayOf(
        0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
        0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
      )
      val videoBytes = ByteArray(4096) { index -> ((index * 17 + 3) and 0xFF).toByte() }
      val audioBytes = ByteArray(1024) { index -> ((index * 13) and 0xFF).toByte() }

      writeZip(
        pptxFile,
        listOf(
          "ppt/presentation.xml" to """
            <p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
              <p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>
            </p:presentation>
          """.trimIndent().toByteArray(StandardCharsets.UTF_8),
          "ppt/_rels/presentation.xml.rels" to """
            <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
              <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
            </Relationships>
          """.trimIndent().toByteArray(StandardCharsets.UTF_8),
          "ppt/slides/slide1.xml" to """
            <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                   xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
                   xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main"
                   xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
              <p:cSld><p:spTree>
                <p:pic><p:blipFill><a:blip><a:extLst><a:ext><asvg:svgBlip r:embed="rIdSvg"/></a:ext></a:extLst></a:blip></p:blipFill></p:pic>
              </p:spTree></p:cSld>
            </p:sld>
          """.trimIndent().toByteArray(StandardCharsets.UTF_8),
          "ppt/slides/_rels/slide1.xml.rels" to """
            <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
              <Relationship Id="rIdLayout" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
              <Relationship Id="rIdSvg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/vector.svg"/>
              <Relationship Id="rIdVid" Type="http://schemas.microsoft.com/office/2007/relationships/media" Target="../media/clip.mp4"/>
              <Relationship Id="rIdAud" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/audio" Target="../media/voice.m4a"/>
            </Relationships>
          """.trimIndent().toByteArray(StandardCharsets.UTF_8),
          "ppt/slideLayouts/slideLayout1.xml" to "<p:sldLayout/>".toByteArray(StandardCharsets.UTF_8),
          "ppt/slideLayouts/_rels/slideLayout1.xml.rels" to """
            <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
              <Relationship Id="rIdMaster" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
            </Relationships>
          """.trimIndent().toByteArray(StandardCharsets.UTF_8),
          "ppt/slideMasters/slideMaster1.xml" to """
            <p:sldMaster xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                         xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
                         xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
              <p:cSld><p:bg><p:bgPr><a:blipFill><a:blip r:embed="rIdBg"/></a:blipFill></p:bgPr></p:bg></p:cSld>
            </p:sldMaster>
          """.trimIndent().toByteArray(StandardCharsets.UTF_8),
          "ppt/slideMasters/_rels/slideMaster1.xml.rels" to """
            <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
              <Relationship Id="rIdTheme" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
              <Relationship Id="rIdBg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/master_bg.png"/>
            </Relationships>
          """.trimIndent().toByteArray(StandardCharsets.UTF_8),
          "ppt/theme/theme1.xml" to "<a:theme name=\"Office\"/>".toByteArray(StandardCharsets.UTF_8),
          "ppt/media/vector.svg" to svgBytes,
          "ppt/media/master_bg.png" to masterPng,
          "ppt/media/clip.mp4" to videoBytes,
          "ppt/media/voice.m4a" to audioBytes,
        ),
      )

      val result = T3PptxExtractor.extractPptxPackageFromFile(
        zipFile = pptxFile,
        outputDir = outDir,
        maxSlides = 200,
        maxImageDim = 1600,
        imageWriter = T3PptxExtractor.plainStreamImageWriter,
      )

      assertTrue(result.xmlEntries.containsKey("ppt/slidelayouts/slidelayout1.xml"))
      assertTrue(result.xmlEntries.containsKey("ppt/slidelayouts/_rels/slidelayout1.xml.rels"))
      assertTrue(result.xmlEntries.containsKey("ppt/slidemasters/slidemaster1.xml"))
      assertTrue(result.xmlEntries.containsKey("ppt/slidemasters/_rels/slidemaster1.xml.rels"))
      assertTrue(result.xmlEntries.containsKey("ppt/theme/theme1.xml"))

      val svgInfo = result.mediaEntries["ppt/media/vector.svg"]
      assertNotNull(svgInfo)
      assertEquals("image/svg+xml", svgInfo!!.mimeType)
      assertArrayEquals(svgBytes, resolveLocalFile(svgInfo.uri).readBytes())

      val bgInfo = result.mediaEntries["ppt/media/master_bg.png"]
      assertNotNull(bgInfo)
      assertEquals("image/png", bgInfo!!.mimeType)

      assertEquals(2, result.embeddedMedia.size)
      assertEquals("video/mp4", result.embeddedMedia["ppt/media/clip.mp4"]?.mimeType)
      assertEquals(videoBytes.size.toLong(), result.embeddedMedia["ppt/media/clip.mp4"]?.sizeBytes)
      assertEquals("audio/mp4", result.embeddedMedia["ppt/media/voice.m4a"]?.mimeType)

      val destVideo = File(tempRoot, "cached-media/clip.mp4")
      val extractedUri = T3PptxExtractor.extractPptxMediaEntryFromFile(
        zipFile = pptxFile,
        entryPath = "PPT/Media/clip.mp4",
        destFile = destVideo,
      )
      assertEquals(destVideo.toURI().toString(), extractedUri)
      assertArrayEquals(videoBytes, destVideo.readBytes())
      assertFalse(File(destVideo.parentFile, "clip.mp4.part").exists())

      // Second call skips copy when destination exists with matching size.
      val sentinel = ByteArray(videoBytes.size) { 0x5A }
      destVideo.writeBytes(sentinel)
      val cachedUri = T3PptxExtractor.extractPptxMediaEntryFromFile(
        zipFile = pptxFile,
        entryPath = "ppt/media/clip.mp4",
        destFile = destVideo,
      )
      assertEquals(destVideo.toURI().toString(), cachedUri)
      assertArrayEquals(sentinel, destVideo.readBytes())

      // Reject traversal and non-media entries.
      try {
        T3PptxExtractor.extractPptxMediaEntryFromFile(
          zipFile = pptxFile,
          entryPath = "../ppt/media/clip.mp4",
          destFile = File(tempRoot, "bad1.mp4"),
        )
        fail("Expected path traversal to be rejected.")
      } catch (_: IllegalArgumentException) {
        // Expected.
      }
      try {
        T3PptxExtractor.extractPptxMediaEntryFromFile(
          zipFile = pptxFile,
          entryPath = "ppt/presentation.xml",
          destFile = File(tempRoot, "bad2.xml"),
        )
        fail("Expected non-media entry to be rejected.")
      } catch (_: IllegalArgumentException) {
        // Expected.
      }
    } finally {
      tempRoot.deleteRecursively()
    }
  }

  @Test
  fun respectsMaxSlidesLimitInPresentationOrder() {
    val tempRoot = Files.createTempDirectory("t3-pptx-maxslides-test").toFile()
    try {
      val pptxFile = File(tempRoot, "many.pptx")
      val outDir = File(tempRoot, "out")
      writeZip(
        pptxFile,
        listOf(
          "ppt/slides/slide3.xml" to "<p:sld/>".toByteArray(StandardCharsets.UTF_8),
          "ppt/slides/slide1.xml" to "<p:sld/>".toByteArray(StandardCharsets.UTF_8),
          "ppt/slides/slide2.xml" to "<p:sld/>".toByteArray(StandardCharsets.UTF_8),
        ),
      )

      val result = T3PptxExtractor.extractPptxPackageFromFile(
        zipFile = pptxFile,
        outputDir = outDir,
        maxSlides = 2,
        maxImageDim = 1600,
        imageWriter = T3PptxExtractor.plainStreamImageWriter,
      )

      assertFalse(result.encrypted)
      assertEquals(
        listOf("ppt/slides/slide1.xml", "ppt/slides/slide2.xml"),
        result.xmlEntries.keys.toList(),
      )
    } finally {
      tempRoot.deleteRecursively()
    }
  }

  @Test
  fun detectsOle2EncryptedPptxHeaderCleanly() {
    val tempRoot = Files.createTempDirectory("t3-pptx-ole2-test").toFile()
    try {
      val encryptedFile = File(tempRoot, "locked.pptx")
      val outDir = File(tempRoot, "out")
      val ole2Bytes = byteArrayOf(
        0xD0.toByte(), 0xCF.toByte(), 0x11, 0xE0.toByte(),
        0xA1.toByte(), 0xB1.toByte(), 0x1A, 0xE1.toByte(),
        0x00, 0x00, 0x00, 0x00,
      )
      encryptedFile.writeBytes(ole2Bytes)

      val result = T3PptxExtractor.extractPptxPackageFromFile(
        zipFile = encryptedFile,
        outputDir = outDir,
        maxSlides = 200,
        maxImageDim = 1600,
        imageWriter = T3PptxExtractor.plainStreamImageWriter,
      )

      assertTrue(result.encrypted)
      assertTrue(result.xmlEntries.isEmpty())
      assertTrue(result.mediaEntries.isEmpty())
    } finally {
      tempRoot.deleteRecursively()
    }
  }

  @Test
  fun boundsOversizedXmlZipBombEntryCleanly() {
    val tempRoot = Files.createTempDirectory("t3-pptx-bomb-test").toFile()
    try {
      val bombFile = File(tempRoot, "bomb.pptx")
      val outDir = File(tempRoot, "out")
      // Highly compressible 3 MB XML payload (> 2 MB single-entry safety cap).
      val oversizedXml = ("<p:sld>" + "A".repeat(3 * 1024 * 1024) + "</p:sld>")
        .toByteArray(StandardCharsets.UTF_8)
      writeZip(bombFile, listOf("ppt/slides/slide1.xml" to oversizedXml))

      try {
        T3PptxExtractor.extractPptxPackageFromFile(
          zipFile = bombFile,
          outputDir = outDir,
          maxSlides = 200,
          maxImageDim = 1600,
          imageWriter = T3PptxExtractor.plainStreamImageWriter,
        )
        fail("Expected oversized XML entry to be rejected.")
      } catch (error: IllegalStateException) {
        assertTrue(error.message?.contains("2 MB") == true)
      }

      // Also verify stream-level bounding even when declared entry size is absent.
      val rawStream = ByteArrayInputStream(ByteArray(2 * 1024 * 1024 + 64) { 'B'.code.toByte() })
      try {
        T3PptxExtractor.readBoundedEntryBytes(
          input = rawStream,
          maxSingleBytes = 2 * 1024 * 1024,
          remainingTotalBytes = 24 * 1024 * 1024,
        )
        fail("Expected raw stream exceeding single-entry limit to be rejected.")
      } catch (error: IllegalStateException) {
        assertTrue(error.message?.contains("2 MB") == true)
      }
    } finally {
      tempRoot.deleteRecursively()
    }
  }

  @Test
  fun streamsHttpDownloadAcrossRedirectWithProgressAndCleansUpOnCancel() {
    val tempRoot = Files.createTempDirectory("t3-download-manager-test").toFile()
    val payload = ByteArray(600 * 1024) { index -> (index % 251).toByte() }
    val cancelStarted = CountDownLatch(1)
    val releaseSlowServer = CountDownLatch(1)
    val serverStopped = AtomicBoolean(false)
    val serverSocket = ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"))
    val acceptThread = Thread {
      while (!serverStopped.get()) {
        val socket = try {
          serverSocket.accept()
        } catch (_: Exception) {
          break
        }
        Thread {
          socket.use { client ->
            try {
              val reader = BufferedReader(InputStreamReader(client.getInputStream(), StandardCharsets.US_ASCII))
              val requestLine = reader.readLine() ?: return@use
              while (true) {
                val line = reader.readLine() ?: break
                if (line.isEmpty()) break
              }
              val path = requestLine.split(" ").getOrNull(1) ?: "/"
              val out = client.getOutputStream()
              when (path) {
                "/redirect" -> {
                  out.write(
                    "HTTP/1.1 302 Found\r\nLocation: /file.bin\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                      .toByteArray(StandardCharsets.US_ASCII),
                  )
                  out.flush()
                }
                "/file.bin" -> {
                  out.write(
                    "HTTP/1.1 200 OK\r\nContent-Length: ${payload.size}\r\nConnection: close\r\n\r\n"
                      .toByteArray(StandardCharsets.US_ASCII),
                  )
                  out.write(payload)
                  out.flush()
                }
                "/slow" -> {
                  out.write(
                    "HTTP/1.1 200 OK\r\nContent-Length: ${10L * 1024L * 1024L}\r\nConnection: close\r\n\r\n"
                      .toByteArray(StandardCharsets.US_ASCII),
                  )
                  out.write(ByteArray(32 * 1024) { 7 })
                  out.flush()
                  cancelStarted.countDown()
                  releaseSlowServer.await(5, TimeUnit.SECONDS)
                }
                else -> {
                  out.write(
                    "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                      .toByteArray(StandardCharsets.US_ASCII),
                  )
                  out.flush()
                }
              }
            } catch (_: Exception) {
              // Expected when client disconnects on cancel.
            }
          }
        }.start()
      }
    }
    try {
      acceptThread.isDaemon = true
      acceptThread.start()

      val port = serverSocket.localPort
      val manager = T3FileDownloadManager()
      val destFile = File(tempRoot, "downloaded.bin")
      val events = ArrayList<Triple<Long, Long, Boolean>>()

      manager.downloadFile(
        url = "http://127.0.0.1:$port/redirect",
        destinationUri = destFile.toURI().toString(),
        downloadId = "dl-1",
      ) { written, total, done ->
        events.add(Triple(written, total, done))
      }

      assertTrue(destFile.isFile)
      assertArrayEquals(payload, destFile.readBytes())
      assertFalse(File(tempRoot, "downloaded.bin.part").exists())
      assertTrue(events.size >= 3)
      assertEquals(Triple(payload.size.toLong(), payload.size.toLong(), true), events.last())

      val cancelledDest = File(tempRoot, "cancelled.bin")
      var thrown: Throwable? = null
      val worker = Thread {
        try {
          manager.downloadFile(
            url = "http://127.0.0.1:$port/slow",
            destinationUri = cancelledDest.toURI().toString(),
            downloadId = "dl-cancel",
          ) { _, _, _ -> }
        } catch (error: Throwable) {
          thrown = error
        }
      }
      worker.start()
      assertTrue(cancelStarted.await(5, TimeUnit.SECONDS))
      manager.cancel("dl-cancel")
      releaseSlowServer.countDown()
      worker.join(5000)

      assertNotNull(thrown)
      assertEquals("Download cancelled.", thrown?.message)
      assertFalse(cancelledDest.exists())
      assertFalse(File(tempRoot, "cancelled.bin.part").exists())
    } finally {
      serverStopped.set(true)
      releaseSlowServer.countDown()
      runCatching { serverSocket.close() }
      acceptThread.join(2000)
      tempRoot.deleteRecursively()
    }
  }

  @Test
  fun sanitizesDownloadFileNamesAcrossTraversalControlCharsJapaneseAndEmptyInputs() {
    assertEquals("secret.pptx", T3AndroidDownloads.sanitizeDownloadFileName("../../etc/secret.pptx"))
    assertEquals("deck.pptx", T3AndroidDownloads.sanitizeDownloadFileName("C:\\Users\\demo\\deck.pptx"))
    assertEquals("helloworld.pdf", T3AndroidDownloads.sanitizeDownloadFileName("hello\u0000\n\tworld.pdf"))
    assertEquals(
      "四半期レビュー_資料2026.pptx",
      T3AndroidDownloads.sanitizeDownloadFileName("四半期レビュー_資料2026.pptx"),
    )
    assertEquals("download", T3AndroidDownloads.sanitizeDownloadFileName(""))
    assertEquals("download", T3AndroidDownloads.sanitizeDownloadFileName("   "))
    assertEquals("download", T3AndroidDownloads.sanitizeDownloadFileName(".."))
    assertEquals("download", T3AndroidDownloads.sanitizeDownloadFileName("../../"))
    assertEquals("download", T3AndroidDownloads.sanitizeDownloadFileName("\u0000\u0007\u001F"))

    val longName = "あ".repeat(120) + ".pptx"
    val sanitizedLong = T3AndroidDownloads.sanitizeDownloadFileName(longName)
    assertTrue(sanitizedLong.endsWith(".pptx"))
    assertTrue(sanitizedLong.toByteArray(StandardCharsets.UTF_8).size <= 255)
  }

  @Test
  fun parsesContentRangeHeadersStrictly() {
    assertEquals(
      ParsedContentRange(start = 1024L, end = 4095L, total = 4096L),
      parseContentRange("bytes 1024-4095/4096"),
    )
    assertEquals(
      ParsedContentRange(start = 0L, end = 99L, total = null),
      parseContentRange("BYTES 0-99/*"),
    )
    assertNull(parseContentRange(null))
    assertNull(parseContentRange(""))
    assertNull(parseContentRange("bytes 500-400/1000"))
    assertNull(parseContentRange("bytes 0-1000/1000"))
    assertNull(parseContentRange("items 0-10/20"))
  }

  @Test
  fun resumesHttpDownloadWithRange206AndFallsBackCleanlyOn200AndCleansPartOnFinalError() {
    val tempRoot = Files.createTempDirectory("t3-download-resume-test").toFile()
    val payload = ByteArray(256 * 1024) { index -> ((index * 31 + 7) % 251).toByte() }
    val splitOffset = 100 * 1024
    val resumeRequests = AtomicInteger(0)
    val fallbackRequests = AtomicInteger(0)
    val failRequests = AtomicInteger(0)
    val recordedRangeHeaders = CopyOnWriteArrayList<String?>()
    val serverStopped = AtomicBoolean(false)
    val serverSocket = ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"))

    val acceptThread = Thread {
      while (!serverStopped.get()) {
        val socket = try {
          serverSocket.accept()
        } catch (_: Exception) {
          break
        }
        Thread {
          socket.use { client ->
            try {
              val reader = BufferedReader(InputStreamReader(client.getInputStream(), StandardCharsets.US_ASCII))
              val requestLine = reader.readLine() ?: return@use
              var rangeHeader: String? = null
              while (true) {
                val line = reader.readLine() ?: break
                if (line.isEmpty()) break
                if (line.startsWith("Range:", ignoreCase = true)) {
                  rangeHeader = line.substringAfter(':').trim()
                }
              }
              val path = requestLine.split(" ").getOrNull(1) ?: "/"
              val out = client.getOutputStream()
              when (path) {
                "/resume-206" -> {
                  val attempt = resumeRequests.incrementAndGet()
                  recordedRangeHeaders.add(rangeHeader)
                  if (attempt == 1) {
                    out.write(
                      "HTTP/1.1 200 OK\r\nContent-Length: ${payload.size}\r\nConnection: close\r\n\r\n"
                        .toByteArray(StandardCharsets.US_ASCII),
                    )
                    out.write(payload, 0, splitOffset)
                    out.flush()
                  } else {
                    val start = rangeHeader?.removePrefix("bytes=")?.substringBefore('-')?.toIntOrNull() ?: 0
                    val remaining = payload.size - start
                    out.write(
                      ("HTTP/1.1 206 Partial Content\r\n" +
                        "Content-Range: bytes $start-${payload.size - 1}/${payload.size}\r\n" +
                        "Content-Length: $remaining\r\n" +
                        "Connection: close\r\n\r\n")
                        .toByteArray(StandardCharsets.US_ASCII),
                    )
                    out.write(payload, start, remaining)
                    out.flush()
                  }
                }
                "/fallback-200" -> {
                  val attempt = fallbackRequests.incrementAndGet()
                  if (attempt == 1) {
                    out.write(
                      "HTTP/1.1 200 OK\r\nContent-Length: ${payload.size}\r\nConnection: close\r\n\r\n"
                        .toByteArray(StandardCharsets.US_ASCII),
                    )
                    out.write(payload, 0, splitOffset)
                    out.flush()
                  } else {
                    out.write(
                      "HTTP/1.1 200 OK\r\nContent-Length: ${payload.size}\r\nConnection: close\r\n\r\n"
                        .toByteArray(StandardCharsets.US_ASCII),
                    )
                    out.write(payload)
                    out.flush()
                  }
                }
                "/always-truncates" -> {
                  failRequests.incrementAndGet()
                  out.write(
                    "HTTP/1.1 200 OK\r\nContent-Length: ${payload.size}\r\nConnection: close\r\n\r\n"
                      .toByteArray(StandardCharsets.US_ASCII),
                  )
                  out.write(payload, 0, 16 * 1024)
                  out.flush()
                }
              }
            } catch (_: Exception) {
              // Ignore expected socket closure errors.
            }
          }
        }.start()
      }
    }

    try {
      acceptThread.isDaemon = true
      acceptThread.start()
      val port = serverSocket.localPort
      val manager = T3FileDownloadManager(maxTransientRetries = 2, retryBackoffMs = 10L)

      val resumedFile = File(tempRoot, "resumed.bin")
      val resumeProgress = ArrayList<Triple<Long, Long, Boolean>>()
      manager.downloadFile(
        url = "http://127.0.0.1:$port/resume-206",
        destinationUri = resumedFile.toURI().toString(),
        downloadId = "dl-resume",
      ) { written, total, done ->
        resumeProgress.add(Triple(written, total, done))
      }

      assertEquals(2, resumeRequests.get())
      assertEquals(listOf(null, "bytes=$splitOffset-"), recordedRangeHeaders)
      assertArrayEquals(payload, resumedFile.readBytes())
      assertFalse(File(tempRoot, "resumed.bin.part").exists())
      assertEquals(Triple(payload.size.toLong(), payload.size.toLong(), true), resumeProgress.last())

      val fallbackFile = File(tempRoot, "fallback.bin")
      manager.downloadFile(
        url = "http://127.0.0.1:$port/fallback-200",
        destinationUri = fallbackFile.toURI().toString(),
        downloadId = "dl-fallback",
      ) { _, _, _ -> }

      assertEquals(2, fallbackRequests.get())
      assertArrayEquals(payload, fallbackFile.readBytes())
      assertFalse(File(tempRoot, "fallback.bin.part").exists())

      val failedFile = File(tempRoot, "failed.bin")
      try {
        manager.downloadFile(
          url = "http://127.0.0.1:$port/always-truncates",
          destinationUri = failedFile.toURI().toString(),
          downloadId = "dl-fail",
        ) { _, _, _ -> }
        fail("Expected download to fail after exhausting transient retries.")
      } catch (_: Exception) {
        // Expected.
      }
      assertEquals(3, failRequests.get())
      assertFalse(failedFile.exists())
      assertFalse(File(tempRoot, "failed.bin.part").exists())
    } finally {
      serverStopped.set(true)
      runCatching { serverSocket.close() }
      acceptThread.join(2000)
      tempRoot.deleteRecursively()
    }
  }

  private fun writeZip(target: File, entries: List<Pair<String, ByteArray>>) {
    ZipOutputStream(FileOutputStream(target)).use { zos ->
      for ((name, bytes) in entries) {
        zos.putNextEntry(ZipEntry(name))
        zos.write(bytes)
        zos.closeEntry()
      }
    }
  }
}
