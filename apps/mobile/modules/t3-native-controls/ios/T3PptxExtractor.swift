import Foundation
import ImageIO
import UniformTypeIdentifiers
import zlib

/// Streams XML parts, referenced slide/layout/master images, and on-demand embedded media
/// directly from a `.pptx` ZIP archive on disk without loading the full archive into RAM.
enum T3PptxExtractor {
  private static let maxSingleXmlBytes = 2 * 1024 * 1024
  private static let maxTotalXmlBytes = 32 * 1024 * 1024
  private static let maxSingleImageBytes: UInt64 = 64 * 1024 * 1024
  private static let maxSingleEmbeddedMediaBytes: UInt64 = 512 * 1024 * 1024
  private static let reencodeImageBytes: UInt64 = 3 * 1024 * 1024
  private static let fallbackUndecodedImageMaxBytes: UInt64 = 8 * 1024 * 1024
  private static let maxTotalImages = 512
  private static let maxImagesPerPart = 32
  private static let transferChunkBytes = 64 * 1024

  private static let ole2Magic: [UInt8] = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]

  private static let imageMimeByExtension: [String: String] = [
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
    ".svg": "image/svg+xml",
  ]

  private static let embeddedMediaMimeByExtension: [String: String] = [
    ".mp4": "video/mp4",
    ".m4v": "video/x-m4v",
    ".mov": "video/quicktime",
    ".webm": "video/webm",
    ".mkv": "video/x-matroska",
    ".3gp": "video/3gpp",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".wav": "audio/wav",
    ".aac": "audio/aac",
    ".ogg": "audio/ogg",
  ]

  private struct OoxmlRel: Sendable {
    let id: String
    let type: String
    let target: String
    let external: Bool
  }

  private struct ExtractedImageInfo: Sendable {
    let uri: String
    let mimeType: String
    let width: Int?
    let height: Int?
  }

  private struct ExtractedEmbeddedMediaInfo: Sendable {
    let entryPath: String
    let mimeType: String
    let sizeBytes: UInt64
  }

  static func extractPackage(
    localUri: String,
    outputDirUri: String,
    maxSlides: Int = 200,
    maxImageDim: Int = 1600
  ) throws -> [String: Any] {
    let zipURL = try resolveLocalFileURL(localUri)
    let outputDirURL = try resolveLocalFileURL(outputDirUri)
    guard FileManager.default.fileExists(atPath: zipURL.path) else {
      throw makeError("Presentation file does not exist.")
    }

    if try hasOle2MagicHeader(zipURL) {
      return encryptedPackageDictionary()
    }

    let archive: DiskZipArchive
    do {
      archive = try DiskZipArchive(fileURL: zipURL)
    } catch let error as ZipArchiveError {
      if case .encrypted = error {
        return encryptedPackageDictionary()
      }
      throw error
    }
    defer { archive.close() }

    let boundedMaxSlides = min(max(maxSlides, 1), 200)
    let boundedMaxImageDim = min(max(maxImageDim, 256), 4096)

    do {
      return try extractFromArchive(
        archive: archive,
        outputDirURL: outputDirURL,
        maxSlides: boundedMaxSlides,
        maxImageDim: boundedMaxImageDim
      )
    } catch let error as ZipArchiveError {
      if case .encrypted = error {
        return encryptedPackageDictionary()
      }
      throw error
    }
  }

  static func extractMediaEntry(
    localUri: String,
    entryPath: String,
    destFileUri: String
  ) throws -> String {
    let zipURL = try resolveLocalFileURL(localUri)
    let destURL = try resolveLocalFileURL(destFileUri)
    guard FileManager.default.fileExists(atPath: zipURL.path) else {
      throw makeError("Presentation file does not exist.")
    }

    let normalizedTarget = try validateRequestedMediaEntryPath(entryPath)
    let archive = try DiskZipArchive(fileURL: zipURL)
    defer { archive.close() }

    guard let entry = archive.entry(forNormalizedPath: normalizedTarget) else {
      throw makeError("Embedded media entry not found: \(entryPath)")
    }
    if entry.uncompressedSize > maxSingleEmbeddedMediaBytes {
      throw makeError("Embedded media entry exceeds the 512 MB safety limit.")
    }

    let fm = FileManager.default
    if entry.uncompressedSize > 0,
       fm.fileExists(atPath: destURL.path),
       let attrs = try? fm.attributesOfItem(atPath: destURL.path),
       let existingSize = (attrs[.size] as? NSNumber)?.uint64Value,
       existingSize == entry.uncompressedSize {
      return destURL.absoluteString
    }

    let parentDir = destURL.deletingLastPathComponent()
    try fm.createDirectory(at: parentDir, withIntermediateDirectories: true)
    let partURL = parentDir.appendingPathComponent(destURL.lastPathComponent + ".part")
    if fm.fileExists(atPath: partURL.path) {
      try? fm.removeItem(at: partURL)
    }

    do {
      guard fm.createFile(atPath: partURL.path, contents: nil) else {
        throw makeError("Could not create temporary media file.")
      }
      let outHandle = try FileHandle(forWritingTo: partURL)
      defer { try? outHandle.close() }

      try archive.streamEntry(entry, maxBytes: maxSingleEmbeddedMediaBytes) { chunk in
        try outHandle.write(contentsOf: chunk)
      }
      try outHandle.synchronize()
      try outHandle.close()

      if fm.fileExists(atPath: destURL.path) {
        try fm.removeItem(at: destURL)
      }
      try fm.moveItem(at: partURL, to: destURL)
      return destURL.absoluteString
    } catch {
      try? fm.removeItem(at: partURL)
      throw error
    }
  }

  private static func encryptedPackageDictionary() -> [String: Any] {
    [
      "encrypted": true,
      "xmlEntries": [String: String](),
      "mediaEntries": [String: [String: Any]](),
      "embeddedMedia": [String: [String: Any]](),
    ]
  }

  private static func extractFromArchive(
    archive: DiskZipArchive,
    outputDirURL: URL,
    maxSlides: Int,
    maxImageDim: Int
  ) throws -> [String: Any] {
    var xmlEntries: [String: String] = [:]
    var remainingXmlBytes = maxTotalXmlBytes

    func readXmlIfPresent(_ path: String) throws -> String? {
      if let cached = xmlEntries[path] {
        return cached
      }
      guard let entry = archive.entry(forNormalizedPath: path) else {
        return nil
      }
      if entry.uncompressedSize > UInt64(maxSingleXmlBytes) {
        throw makeError("Presentation XML entry exceeds the 2 MB safety limit.")
      }
      if entry.uncompressedSize > UInt64(remainingXmlBytes) {
        throw makeError("Presentation XML content exceeds the 32 MB safety limit.")
      }
      let effectiveLimit = UInt64(min(maxSingleXmlBytes, remainingXmlBytes))
      var data = Data()
      if entry.uncompressedSize > 0 && entry.uncompressedSize <= effectiveLimit {
        data.reserveCapacity(Int(entry.uncompressedSize))
      }
      try archive.streamEntry(entry, maxBytes: effectiveLimit) { chunk in
        data.append(contentsOf: chunk)
      }
      if data.count > maxSingleXmlBytes {
        throw makeError("Presentation XML entry exceeds the 2 MB safety limit.")
      }
      if data.count > remainingXmlBytes {
        throw makeError("Presentation XML content exceeds the 32 MB safety limit.")
      }
      remainingXmlBytes -= data.count
      let text = String(decoding: data, as: UTF8.self)
      xmlEntries[path] = text
      return text
    }

    let presentationXml = try readXmlIfPresent("ppt/presentation.xml")
    let presentationRelsXml = try readXmlIfPresent("ppt/_rels/presentation.xml.rels")
    let presentationRels = presentationRelsXml.map(parseRelationships) ?? [:]

    let orderedSlidePaths = Array(
      discoverSlidePaths(
        presentationXml: presentationXml,
        presentationRels: presentationRels,
        entryPaths: archive.normalizedPaths
      )
      .filter { archive.entry(forNormalizedPath: $0) != nil }
      .prefix(maxSlides)
    )

    var selectedMediaOrder: [String] = []
    var selectedMediaSet: Set<String> = []
    var embeddedMedia: [String: ExtractedEmbeddedMediaInfo] = [:]
    var slideLayoutOrder: [String] = []
    var slideLayoutSet: Set<String> = []
    var slideMasterOrder: [String] = []
    var slideMasterSet: Set<String> = []
    var themeOrder: [String] = []
    var themeSet: Set<String> = []

    func enqueue(_ path: String, into order: inout [String], seen: inout Set<String>) {
      if seen.insert(path).inserted {
        order.append(path)
      }
    }

    func collectPartImages(
      partPath: String,
      partXml: String,
      partRels: [String: OoxmlRel],
      maxPerPart: Int
    ) {
      var partImageCount = 0
      var seenPartMedia: Set<String> = []

      func considerImage(_ rel: OoxmlRel) {
        guard partImageCount < maxPerPart, !rel.external else { return }
        guard let mediaPath = resolveOoxmlTarget(sourcePartPath: partPath, target: rel.target) else { return }
        guard archive.entry(forNormalizedPath: mediaPath) != nil else { return }
        guard imageMimeForPath(mediaPath) != nil else { return }
        guard seenPartMedia.insert(mediaPath).inserted else { return }
        if selectedMediaSet.contains(mediaPath) {
          partImageCount += 1
          return
        }
        guard selectedMediaSet.count < maxTotalImages else { return }
        selectedMediaSet.insert(mediaPath)
        selectedMediaOrder.append(mediaPath)
        partImageCount += 1
      }

      let cleaned = stripXmlComments(partXml)
      for attrs in findTagAttributes(in: cleaned, tagNames: ["blip", "svgBlip"]) {
        if partImageCount >= maxPerPart { break }
        guard let embedId = attrs["r:embed"] ?? attrs["embed"], let rel = partRels[embedId] else {
          continue
        }
        considerImage(rel)
      }

      for rel in partRels.values {
        if partImageCount >= maxPerPart { break }
        considerImage(rel)
      }
    }

    func collectEmbeddedMedia(partPath: String, partRels: [String: OoxmlRel]) {
      for rel in partRels.values {
        guard !rel.external else { continue }
        guard let mediaPath = resolveOoxmlTarget(sourcePartPath: partPath, target: rel.target) else { continue }
        guard let entry = archive.entry(forNormalizedPath: mediaPath) else { continue }
        guard let mimeType = embeddedMediaMimeForPath(mediaPath) else { continue }
        if embeddedMedia[mediaPath] == nil {
          embeddedMedia[mediaPath] = ExtractedEmbeddedMediaInfo(
            entryPath: mediaPath,
            mimeType: mimeType,
            sizeBytes: entry.uncompressedSize
          )
        }
      }
    }

    for rel in presentationRels.values {
      guard !rel.external else { continue }
      let relTypeLower = rel.type.lowercased()
      guard let targetPath = resolveOoxmlTarget(sourcePartPath: "ppt/presentation.xml", target: rel.target),
            archive.entry(forNormalizedPath: targetPath) != nil
      else { continue }
      if relTypeLower.hasSuffix("/slidemaster") || isSlideMasterTarget(rel.target) {
        enqueue(targetPath, into: &slideMasterOrder, seen: &slideMasterSet)
      } else if relTypeLower.hasSuffix("/theme") || isThemeTarget(rel.target) {
        enqueue(targetPath, into: &themeOrder, seen: &themeSet)
      }
    }

    for slidePath in orderedSlidePaths {
      guard let slideXml = try readXmlIfPresent(slidePath) else { continue }
      let slideRelsXml = try readXmlIfPresent(relsPathForPart(slidePath))
      let slideRels = slideRelsXml.map(parseRelationships) ?? [:]

      for rel in slideRels.values {
        guard !rel.external else { continue }
        let relTypeLower = rel.type.lowercased()
        guard let resolvedTarget = resolveOoxmlTarget(sourcePartPath: slidePath, target: rel.target),
              archive.entry(forNormalizedPath: resolvedTarget) != nil
        else { continue }
        if relTypeLower.hasSuffix("/notesslide") || isNotesTarget(rel.target) {
          _ = try readXmlIfPresent(resolvedTarget)
        } else if relTypeLower.hasSuffix("/slidelayout") || isSlideLayoutTarget(rel.target) {
          enqueue(resolvedTarget, into: &slideLayoutOrder, seen: &slideLayoutSet)
        } else if relTypeLower.hasSuffix("/themeoverride") || relTypeLower.hasSuffix("/theme") || isThemeTarget(rel.target) {
          enqueue(resolvedTarget, into: &themeOrder, seen: &themeSet)
        }
      }

      collectPartImages(partPath: slidePath, partXml: slideXml, partRels: slideRels, maxPerPart: maxImagesPerPart)
      collectEmbeddedMedia(partPath: slidePath, partRels: slideRels)
    }

    for layoutPath in slideLayoutOrder {
      guard let layoutXml = try readXmlIfPresent(layoutPath) else { continue }
      let layoutRelsXml = try readXmlIfPresent(relsPathForPart(layoutPath))
      let layoutRels = layoutRelsXml.map(parseRelationships) ?? [:]
      for rel in layoutRels.values {
        guard !rel.external else { continue }
        let relTypeLower = rel.type.lowercased()
        guard let resolvedTarget = resolveOoxmlTarget(sourcePartPath: layoutPath, target: rel.target),
              archive.entry(forNormalizedPath: resolvedTarget) != nil
        else { continue }
        if relTypeLower.hasSuffix("/slidemaster") || isSlideMasterTarget(rel.target) {
          enqueue(resolvedTarget, into: &slideMasterOrder, seen: &slideMasterSet)
        } else if relTypeLower.hasSuffix("/themeoverride") || relTypeLower.hasSuffix("/theme") || isThemeTarget(rel.target) {
          enqueue(resolvedTarget, into: &themeOrder, seen: &themeSet)
        }
      }
      collectPartImages(partPath: layoutPath, partXml: layoutXml, partRels: layoutRels, maxPerPart: maxImagesPerPart)
    }

    for masterPath in slideMasterOrder {
      guard let masterXml = try readXmlIfPresent(masterPath) else { continue }
      let masterRelsXml = try readXmlIfPresent(relsPathForPart(masterPath))
      let masterRels = masterRelsXml.map(parseRelationships) ?? [:]
      for rel in masterRels.values {
        guard !rel.external else { continue }
        let relTypeLower = rel.type.lowercased()
        guard let resolvedTarget = resolveOoxmlTarget(sourcePartPath: masterPath, target: rel.target),
              archive.entry(forNormalizedPath: resolvedTarget) != nil
        else { continue }
        if relTypeLower.hasSuffix("/theme") || relTypeLower.hasSuffix("/themeoverride") || isThemeTarget(rel.target) {
          enqueue(resolvedTarget, into: &themeOrder, seen: &themeSet)
        }
      }
      collectPartImages(partPath: masterPath, partXml: masterXml, partRels: masterRels, maxPerPart: maxImagesPerPart)
    }

    if themeOrder.isEmpty, archive.entry(forNormalizedPath: "ppt/theme/theme1.xml") != nil {
      enqueue("ppt/theme/theme1.xml", into: &themeOrder, seen: &themeSet)
    }
    for themePath in themeOrder {
      _ = try readXmlIfPresent(themePath)
    }

    var mediaEntries: [String: [String: Any]] = [:]
    if !selectedMediaOrder.isEmpty {
      try FileManager.default.createDirectory(at: outputDirURL, withIntermediateDirectories: true)
      var imageIndex = 0
      for mediaPath in selectedMediaOrder {
        guard let entry = archive.entry(forNormalizedPath: mediaPath),
              let mimeType = imageMimeForPath(mediaPath),
              entry.uncompressedSize <= maxSingleImageBytes
        else { continue }
        let ext = fileExtension(of: mediaPath)
        if let written = writeExtractedImage(
          archive: archive,
          entry: entry,
          outputDirURL: outputDirURL,
          index: imageIndex,
          extension: ext,
          mimeType: mimeType,
          maxImageDim: maxImageDim
        ) {
          mediaEntries[mediaPath] = [
            "uri": written.uri,
            "mimeType": written.mimeType,
            "width": written.width ?? NSNull(),
            "height": written.height ?? NSNull(),
          ]
          imageIndex += 1
        }
      }
    }

    var embeddedMediaMap: [String: [String: Any]] = [:]
    for (key, info) in embeddedMedia {
      embeddedMediaMap[key] = [
        "entryPath": info.entryPath,
        "mimeType": info.mimeType,
        "sizeBytes": Double(info.sizeBytes),
      ]
    }

    return [
      "encrypted": false,
      "xmlEntries": xmlEntries,
      "mediaEntries": mediaEntries,
      "embeddedMedia": embeddedMediaMap,
    ]
  }

  private static func writeExtractedImage(
    archive: DiskZipArchive,
    entry: DiskZipEntry,
    outputDirURL: URL,
    index: Int,
    extension ext: String,
    mimeType: String,
    maxImageDim: Int
  ) -> ExtractedImageInfo? {
    let fm = FileManager.default
    let rawURL = outputDirURL.appendingPathComponent("img_\(index)\(ext)")
    if fm.fileExists(atPath: rawURL.path) {
      try? fm.removeItem(at: rawURL)
    }

    var writtenBytes: UInt64 = 0
    do {
      guard fm.createFile(atPath: rawURL.path, contents: nil) else { return nil }
      let outHandle = try FileHandle(forWritingTo: rawURL)
      defer { try? outHandle.close() }
      try archive.streamEntry(entry, maxBytes: maxSingleImageBytes) { chunk in
        writtenBytes += UInt64(chunk.count)
        try outHandle.write(contentsOf: chunk)
      }
    } catch {
      try? fm.removeItem(at: rawURL)
      return nil
    }

    guard writtenBytes > 0 else {
      try? fm.removeItem(at: rawURL)
      return nil
    }

    if mimeType == "image/svg+xml" {
      return ExtractedImageInfo(uri: rawURL.absoluteString, mimeType: mimeType, width: nil, height: nil)
    }

    let sourceOptions: [CFString: Any] = [kCGImageSourceShouldCache: false]
    guard let imageSource = CGImageSourceCreateWithURL(rawURL as CFURL, sourceOptions as CFDictionary) else {
      if writtenBytes <= fallbackUndecodedImageMaxBytes {
        return ExtractedImageInfo(uri: rawURL.absoluteString, mimeType: mimeType, width: nil, height: nil)
      }
      try? fm.removeItem(at: rawURL)
      return nil
    }

    let props = CGImageSourceCopyPropertiesAtIndex(imageSource, 0, nil) as? [CFString: Any]
    let origWidth = (props?[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue
    let origHeight = (props?[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue
    let safeMaxDim = min(max(maxImageDim, 256), 4096)

    let isGif = mimeType == "image/gif"
    let exceedsDim = (origWidth.map { $0 > safeMaxDim } ?? false) || (origHeight.map { $0 > safeMaxDim } ?? false)
    let exceedsSize = writtenBytes > reencodeImageBytes

    if (!exceedsDim && !exceedsSize) || (isGif && !exceedsSize) {
      return ExtractedImageInfo(
        uri: rawURL.absoluteString,
        mimeType: mimeType,
        width: origWidth.flatMap { $0 > 0 ? $0 : nil },
        height: origHeight.flatMap { $0 > 0 ? $0 : nil }
      )
    }

    let thumbOptions: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceThumbnailMaxPixelSize: safeMaxDim,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
    ]
    guard let thumbnail = CGImageSourceCreateThumbnailAtIndex(imageSource, 0, thumbOptions as CFDictionary) else {
      if writtenBytes <= fallbackUndecodedImageMaxBytes {
        return ExtractedImageInfo(
          uri: rawURL.absoluteString,
          mimeType: mimeType,
          width: origWidth.flatMap { $0 > 0 ? $0 : nil },
          height: origHeight.flatMap { $0 > 0 ? $0 : nil }
        )
      }
      try? fm.removeItem(at: rawURL)
      return nil
    }

    let hasAlpha: Bool
    switch thumbnail.alphaInfo {
    case .none, .noneSkipFirst, .noneSkipLast:
      hasAlpha = false
    default:
      hasAlpha = true
    }

    let keepPng = (mimeType == "image/png" || mimeType == "image/webp") && hasAlpha
    let outExt = keepPng ? ".png" : ".jpg"
    let outMime = keepPng ? "image/png" : "image/jpeg"
    let outType = keepPng ? UTType.png.identifier : UTType.jpeg.identifier
    let scaledURL = outputDirURL.appendingPathComponent("img_\(index)_scaled\(outExt)")
    if fm.fileExists(atPath: scaledURL.path) {
      try? fm.removeItem(at: scaledURL)
    }

    guard let destination = CGImageDestinationCreateWithURL(scaledURL as CFURL, outType as CFString, 1, nil) else {
      try? fm.removeItem(at: rawURL)
      return nil
    }
    let destProps: [CFString: Any] = keepPng ? [:] : [kCGImageDestinationLossyCompressionQuality: 0.85]
    CGImageDestinationAddImage(destination, thumbnail, destProps as CFDictionary)
    guard CGImageDestinationFinalize(destination) else {
      try? fm.removeItem(at: scaledURL)
      try? fm.removeItem(at: rawURL)
      return nil
    }

    try? fm.removeItem(at: rawURL)
    return ExtractedImageInfo(
      uri: scaledURL.absoluteString,
      mimeType: outMime,
      width: thumbnail.width > 0 ? thumbnail.width : nil,
      height: thumbnail.height > 0 ? thumbnail.height : nil
    )
  }

  private static func validateRequestedMediaEntryPath(_ entryPath: String) throws -> String {
    let trimmed = entryPath.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else {
      throw makeError("Media entry path is required.")
    }
    if hasSchemePrefix(trimmed) {
      throw makeError("Unsupported media entry path.")
    }
    let slashNormalized = trimmed.replacingOccurrences(of: "\\", with: "/")
    if slashNormalized.split(separator: "/").contains("..") {
      throw makeError("Invalid media entry path traversal.")
    }
    let normalized = normalizeZipPath(slashNormalized)
    guard !normalized.isEmpty else {
      throw makeError("Media entry path is empty.")
    }
    guard embeddedMediaMimeForPath(normalized) != nil || imageMimeForPath(normalized) != nil else {
      throw makeError("Unsupported embedded media entry type: \(entryPath)")
    }
    return normalized
  }

  private static func resolveLocalFileURL(_ uriOrPath: String) throws -> URL {
    let trimmed = uriOrPath.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else {
      throw makeError("File URI is empty.")
    }
    if trimmed.lowercased().hasPrefix("file:") {
      guard let url = URL(string: trimmed), url.isFileURL else {
        throw makeError("Invalid file URI: \(uriOrPath)")
      }
      return url
    }
    return URL(fileURLWithPath: trimmed)
  }

  private static func hasOle2MagicHeader(_ url: URL) throws -> Bool {
    let handle = try FileHandle(forReadingFrom: url)
    defer { try? handle.close() }
    guard let header = try handle.read(upToCount: ole2Magic.count), header.count == ole2Magic.count else {
      return false
    }
    return Array(header) == ole2Magic
  }

  static func normalizeZipPath(_ path: String) -> String {
    var s = path.replacingOccurrences(of: "\\", with: "/")
    while s.hasPrefix("./") {
      s.removeFirst(2)
    }
    while s.hasPrefix("/") {
      s.removeFirst()
    }
    return s.lowercased()
  }

  private static func relsPathForPart(_ partPath: String) -> String {
    var normalized = partPath.replacingOccurrences(of: "\\", with: "/")
    while normalized.hasPrefix("/") {
      normalized.removeFirst()
    }
    guard let slash = normalized.lastIndex(of: "/") else {
      return "_rels/\(normalized).rels".lowercased()
    }
    let dir = normalized[..<slash]
    let name = normalized[normalized.index(after: slash)...]
    return "\(dir)/_rels/\(name).rels".lowercased()
  }

  private static func resolveOoxmlTarget(sourcePartPath: String, target: String) -> String? {
    let trimmed = target.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, !hasSchemePrefix(trimmed) else { return nil }
    var normalizedTarget = trimmed.replacingOccurrences(of: "\\", with: "/")
    if let hash = normalizedTarget.firstIndex(of: "#") {
      normalizedTarget = String(normalizedTarget[..<hash])
    }
    if let query = normalizedTarget.firstIndex(of: "?") {
      normalizedTarget = String(normalizedTarget[..<query])
    }

    var segments: [String] = []
    if !normalizedTarget.hasPrefix("/") {
      var src = sourcePartPath.replacingOccurrences(of: "\\", with: "/")
      while src.hasPrefix("/") {
        src.removeFirst()
      }
      let srcParts = src.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
      if srcParts.count > 1 {
        segments.append(contentsOf: srcParts.dropLast())
      }
    }

    for partSub in normalizedTarget.split(separator: "/") {
      let part = String(partSub)
      if part.isEmpty || part == "." { continue }
      if part == ".." {
        guard !segments.isEmpty else { return nil }
        segments.removeLast()
        continue
      }
      segments.append(part)
    }
    return segments.isEmpty ? nil : segments.joined(separator: "/").lowercased()
  }

  private static func discoverSlidePaths(
    presentationXml: String?,
    presentationRels: [String: OoxmlRel],
    entryPaths: [String]
  ) -> [String] {
    var slidePaths: [String] = []
    if let presentationXml {
      let cleaned = stripXmlComments(presentationXml)
      var seen: Set<String> = []
      for attrs in findTagAttributes(in: cleaned, tagNames: ["sldId"]) {
        guard let relId = attrs["r:id"] ?? attrs["id"],
              let rel = presentationRels[relId],
              !rel.external,
              let resolved = resolveOoxmlTarget(sourcePartPath: "ppt/presentation.xml", target: rel.target)
        else { continue }
        if seen.insert(resolved).inserted {
          slidePaths.append(resolved)
        }
      }
    }

    if slidePaths.isEmpty {
      let discovered: [(Int, String)] = entryPaths.compactMap { path in
        guard path.hasPrefix("ppt/slides/slide"), path.hasSuffix(".xml") else { return nil }
        let start = path.index(path.startIndex, offsetBy: "ppt/slides/slide".count)
        let end = path.index(path.endIndex, offsetBy: -".xml".count)
        guard start < end, let order = Int(path[start..<end]) else { return nil }
        return (order, path)
      }
      slidePaths = discovered.sorted { $0.0 < $1.0 }.map { $0.1 }
    }

    return slidePaths
  }

  private static func parseRelationships(_ relsXml: String) -> [String: OoxmlRel] {
    var rels: [String: OoxmlRel] = [:]
    let cleaned = stripXmlComments(relsXml)
    for attrs in findTagAttributes(in: cleaned, tagNames: ["Relationship"]) {
      guard let id = attrs["Id"], !id.isEmpty,
            let target = attrs["Target"], !target.isEmpty
      else { continue }
      rels[id] = OoxmlRel(
        id: id,
        type: attrs["Type"] ?? "",
        target: target,
        external: attrs["TargetMode"]?.lowercased() == "external"
      )
    }
    return rels
  }

  private static func stripXmlComments(_ xml: String) -> String {
    guard xml.contains("<!--") else { return xml }
    var result = ""
    result.reserveCapacity(xml.count)
    var cursor = xml.startIndex
    while let start = xml.range(of: "<!--", range: cursor..<xml.endIndex) {
      result.append(contentsOf: xml[cursor..<start.lowerBound])
      if let end = xml.range(of: "-->", range: start.upperBound..<xml.endIndex) {
        cursor = end.upperBound
      } else {
        cursor = xml.endIndex
        break
      }
    }
    if cursor < xml.endIndex {
      result.append(contentsOf: xml[cursor..<xml.endIndex])
    }
    return result
  }

  private static func findTagAttributes(in xml: String, tagNames: Set<String>) -> [[String: String]] {
    var results: [[String: String]] = []
    let utf8 = Array(xml.utf8)
    let len = utf8.count
    var i = 0

    while i < len {
      if utf8[i] != 0x3C { // '<'
        i += 1
        continue
      }
      i += 1
      if i >= len { break }
      let nextByte = utf8[i]
      if nextByte == 0x2F || nextByte == 0x21 || nextByte == 0x3F { // '/', '!', '?'
        continue
      }
      let nameStart = i
      while i < len && !isAsciiWhitespace(utf8[i]) && utf8[i] != 0x3E && utf8[i] != 0x2F {
        i += 1
      }
      let fullName = String(decoding: utf8[nameStart..<i], as: UTF8.self)
      let localName: String
      if let colon = fullName.firstIndex(of: ":") {
        localName = String(fullName[fullName.index(after: colon)...])
      } else {
        localName = fullName
      }

      let attrStart = i
      var inQuote: UInt8 = 0
      while i < len {
        let b = utf8[i]
        if inQuote != 0 {
          if b == inQuote { inQuote = 0 }
        } else if b == 0x22 || b == 0x27 {
          inQuote = b
        } else if b == 0x3E { // '>'
          break
        }
        i += 1
      }
      let tagEnd = i
      if i < len { i += 1 }

      guard tagNames.contains(localName) else { continue }
      var attrEnd = tagEnd
      if attrEnd > attrStart && utf8[attrEnd - 1] == 0x2F {
        attrEnd -= 1
      }
      let rawAttrs = String(decoding: utf8[attrStart..<attrEnd], as: UTF8.self)
      results.append(parseXmlAttributes(rawAttrs))
    }

    return results
  }

  private static func parseXmlAttributes(_ rawAttrs: String) -> [String: String] {
    var attrs: [String: String] = [:]
    let utf8 = Array(rawAttrs.utf8)
    let len = utf8.count
    var i = 0

    while i < len {
      while i < len && isAsciiWhitespace(utf8[i]) { i += 1 }
      let nameStart = i
      while i < len && !isAsciiWhitespace(utf8[i]) && utf8[i] != 0x3D { i += 1 }
      let nameEnd = i
      while i < len && isAsciiWhitespace(utf8[i]) { i += 1 }
      guard i < len && utf8[i] == 0x3D else {
        if i == nameStart { i += 1 }
        continue
      }
      i += 1 // '='
      while i < len && isAsciiWhitespace(utf8[i]) { i += 1 }
      guard i < len && (utf8[i] == 0x22 || utf8[i] == 0x27) else { continue }
      let quote = utf8[i]
      i += 1
      let valStart = i
      while i < len && utf8[i] != quote { i += 1 }
      let valEnd = i
      if i < len { i += 1 }

      guard nameEnd > nameStart else { continue }
      let name = String(decoding: utf8[nameStart..<nameEnd], as: UTF8.self)
      let rawValue = String(decoding: utf8[valStart..<valEnd], as: UTF8.self)
      let decoded = decodeXmlEntities(rawValue)
      attrs[name] = decoded
      if let colon = name.firstIndex(of: ":") {
        attrs[String(name[name.index(after: colon)...])] = decoded
      }
    }

    return attrs
  }

  private static func decodeXmlEntities(_ text: String) -> String {
    guard text.contains("&") else { return text }
    var out = ""
    out.reserveCapacity(text.count)
    var i = text.startIndex
    while i < text.endIndex {
      let ch = text[i]
      if ch == "&", let semi = text[i...].firstIndex(of: ";") {
        let entity = String(text[text.index(after: i)..<semi])
        if let decoded = decodeSingleEntity(entity) {
          out.append(decoded)
          i = text.index(after: semi)
          continue
        }
      }
      out.append(ch)
      i = text.index(after: i)
    }
    return out
  }

  private static func decodeSingleEntity(_ entity: String) -> String? {
    switch entity {
    case "amp": return "&"
    case "lt": return "<"
    case "gt": return ">"
    case "quot": return "\""
    case "apos": return "'"
    default:
      if entity.hasPrefix("#x") || entity.hasPrefix("#X") {
        guard let code = UInt32(entity.dropFirst(2), radix: 16), let scalar = UnicodeScalar(code) else {
          return nil
        }
        return String(scalar)
      }
      if entity.hasPrefix("#") {
        guard let code = UInt32(entity.dropFirst(), radix: 10), let scalar = UnicodeScalar(code) else {
          return nil
        }
        return String(scalar)
      }
      return nil
    }
  }

  private static func isAsciiWhitespace(_ byte: UInt8) -> Bool {
    byte == 0x20 || byte == 0x09 || byte == 0x0A || byte == 0x0D
  }

  private static func hasSchemePrefix(_ text: String) -> Bool {
    guard let colon = text.firstIndex(of: ":"), colon > text.startIndex else { return false }
    let prefix = text[..<colon]
    guard let first = prefix.first, first.isASCII && first.isLetter else { return false }
    return prefix.allSatisfy { ch in
      ch.isASCII && (ch.isLetter || ch.isNumber || ch == "+" || ch == "." || ch == "-")
    }
  }

  private static func fileExtension(of normalizedPath: String) -> String {
    guard let dot = normalizedPath.lastIndex(of: "."), dot > normalizedPath.startIndex else {
      return ""
    }
    return String(normalizedPath[dot...])
  }

  private static func imageMimeForPath(_ normalizedPath: String) -> String? {
    let ext = fileExtension(of: normalizedPath)
    return ext.isEmpty ? nil : imageMimeByExtension[ext]
  }

  private static func embeddedMediaMimeForPath(_ normalizedPath: String) -> String? {
    let ext = fileExtension(of: normalizedPath)
    return ext.isEmpty ? nil : embeddedMediaMimeByExtension[ext]
  }

  private static func isNotesTarget(_ target: String) -> Bool {
    let lower = target.lowercased()
    return lower.contains("notesslides/notesslide") && lower.hasSuffix(".xml")
  }

  private static func isSlideLayoutTarget(_ target: String) -> Bool {
    let lower = target.lowercased()
    return lower.contains("slidelayouts/slidelayout") && lower.hasSuffix(".xml")
  }

  private static func isSlideMasterTarget(_ target: String) -> Bool {
    let lower = target.lowercased()
    return lower.contains("slidemasters/slidemaster") && lower.hasSuffix(".xml")
  }

  private static func isThemeTarget(_ target: String) -> Bool {
    let lower = target.lowercased()
    return lower.contains("theme/theme") && lower.hasSuffix(".xml")
  }

  private static func makeError(_ message: String) -> NSError {
    NSError(domain: "T3PptxExtractor", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
  }
}

private enum ZipArchiveError: Error, LocalizedError {
  case invalidArchive(String)
  case encrypted
  case entryTooLarge(String)
  case unsupportedCompression(UInt16)
  case decompressionFailed(Int32)

  var errorDescription: String? {
    switch self {
    case .invalidArchive(let reason): return reason
    case .encrypted: return "Presentation is password-protected."
    case .entryTooLarge(let reason): return reason
    case .unsupportedCompression(let method): return "Unsupported ZIP compression method: \(method)."
    case .decompressionFailed(let code): return "ZIP inflate failed with status \(code)."
    }
  }
}

private struct DiskZipEntry: Sendable {
  let name: String
  let normalizedPath: String
  let flags: UInt16
  let compressionMethod: UInt16
  let compressedSize: UInt64
  let uncompressedSize: UInt64
  let localHeaderOffset: UInt64
}

/// Minimal random-access ZIP32/ZIP64 reader backed directly by `FileHandle` + Darwin `zlib`.
private final class DiskZipArchive {
  private static let eocdSignature: UInt32 = 0x06054b50
  private static let zip64LocatorSignature: UInt32 = 0x07064b50
  private static let zip64EocdSignature: UInt32 = 0x06064b50
  private static let centralHeaderSignature: UInt32 = 0x02014b50
  private static let localHeaderSignature: UInt32 = 0x04034b50
  private static let maxCentralDirectoryBytes: UInt64 = 64 * 1024 * 1024
  private static let chunkSize = 64 * 1024

  private let handle: FileHandle
  private let fileSize: UInt64
  private var entriesByPath: [String: DiskZipEntry] = [:]
  private(set) var normalizedPaths: [String] = []

  init(fileURL: URL) throws {
    let handle = try FileHandle(forReadingFrom: fileURL)
    self.handle = handle
    do {
      self.fileSize = try handle.seekToEnd()
      try self.parseCentralDirectory()
    } catch {
      try? handle.close()
      throw error
    }
  }

  func close() {
    try? handle.close()
  }

  func entry(forNormalizedPath path: String) -> DiskZipEntry? {
    entriesByPath[path]
  }

  func streamEntry(
    _ entry: DiskZipEntry,
    maxBytes: UInt64,
    onChunk: (UnsafeBufferPointer<UInt8>) throws -> Void
  ) throws {
    if (entry.flags & 0x0001) != 0 {
      throw ZipArchiveError.encrypted
    }
    guard entry.localHeaderOffset + 30 <= fileSize else {
      throw ZipArchiveError.invalidArchive("ZIP local header is out of bounds.")
    }
    try handle.seek(toOffset: entry.localHeaderOffset)
    guard let localHeader = try handle.read(upToCount: 30), localHeader.count == 30 else {
      throw ZipArchiveError.invalidArchive("Truncated ZIP local header.")
    }
    guard readUInt32LE(localHeader, at: 0) == Self.localHeaderSignature else {
      throw ZipArchiveError.invalidArchive("Invalid ZIP local header signature.")
    }
    let localFlags = readUInt16LE(localHeader, at: 6)
    if (localFlags & 0x0001) != 0 {
      throw ZipArchiveError.encrypted
    }
    let localNameLen = UInt64(readUInt16LE(localHeader, at: 26))
    let localExtraLen = UInt64(readUInt16LE(localHeader, at: 28))
    let dataOffset = entry.localHeaderOffset + 30 + localNameLen + localExtraLen
    guard dataOffset <= fileSize, entry.compressedSize <= fileSize - dataOffset else {
      throw ZipArchiveError.invalidArchive("ZIP entry payload exceeds file size.")
    }
    try handle.seek(toOffset: dataOffset)

    switch entry.compressionMethod {
    case 0:
      try streamStored(compressedSize: entry.compressedSize, maxBytes: maxBytes, onChunk: onChunk)
    case 8:
      try streamDeflated(compressedSize: entry.compressedSize, maxBytes: maxBytes, onChunk: onChunk)
    default:
      throw ZipArchiveError.unsupportedCompression(entry.compressionMethod)
    }
  }

  private func streamStored(
    compressedSize: UInt64,
    maxBytes: UInt64,
    onChunk: (UnsafeBufferPointer<UInt8>) throws -> Void
  ) throws {
    if compressedSize > maxBytes {
      throw ZipArchiveError.entryTooLarge("ZIP entry exceeds safety limit.")
    }
    var remaining = compressedSize
    while remaining > 0 {
      let toRead = Int(min(remaining, UInt64(Self.chunkSize)))
      guard let data = try handle.read(upToCount: toRead), !data.isEmpty else {
        throw ZipArchiveError.invalidArchive("Unexpected end of stored ZIP entry.")
      }
      remaining -= UInt64(data.count)
      try data.withUnsafeBytes { raw in
        let typed = raw.bindMemory(to: UInt8.self)
        try onChunk(typed)
      }
    }
  }

  private func streamDeflated(
    compressedSize: UInt64,
    maxBytes: UInt64,
    onChunk: (UnsafeBufferPointer<UInt8>) throws -> Void
  ) throws {
    var stream = z_stream()
    let initStatus = inflateInit2_(
      &stream,
      -MAX_WBITS,
      ZLIB_VERSION,
      Int32(MemoryLayout<z_stream>.size)
    )
    guard initStatus == Z_OK else {
      throw ZipArchiveError.decompressionFailed(initStatus)
    }
    defer { inflateEnd(&stream) }

    var outBuffer = [UInt8](repeating: 0, count: Self.chunkSize)
    var remainingInput = compressedSize
    var totalOutput: UInt64 = 0
    var finished = false

    while !finished {
      if remainingInput == 0 {
        break
      }
      let toRead = Int(min(remainingInput, UInt64(Self.chunkSize)))
      guard let inData = try handle.read(upToCount: toRead), !inData.isEmpty else {
        throw ZipArchiveError.invalidArchive("Unexpected end of deflated ZIP entry.")
      }
      remainingInput -= UInt64(inData.count)
      var inBytes = Array(inData)

      try inBytes.withUnsafeMutableBufferPointer { inPtr in
        stream.next_in = inPtr.baseAddress
        stream.avail_in = uInt(inPtr.count)

        while stream.avail_in > 0 && !finished {
          var produced = 0
          var status: Int32 = Z_OK

          outBuffer.withUnsafeMutableBufferPointer { outPtr in
            stream.next_out = outPtr.baseAddress
            stream.avail_out = uInt(outPtr.count)
            status = inflate(&stream, Z_NO_FLUSH)
            produced = outPtr.count - Int(stream.avail_out)
          }

          if produced > 0 {
            totalOutput += UInt64(produced)
            if totalOutput > maxBytes {
              throw ZipArchiveError.entryTooLarge("ZIP entry exceeds safety limit.")
            }
            try outBuffer.withUnsafeBufferPointer { buf in
              let slice = UnsafeBufferPointer(start: buf.baseAddress, count: produced)
              try onChunk(slice)
            }
          }

          if status == Z_STREAM_END {
            finished = true
            break
          }
          if status != Z_OK && status != Z_BUF_ERROR {
            throw ZipArchiveError.decompressionFailed(status)
          }
          if status == Z_BUF_ERROR && produced == 0 {
            break
          }
        }
      }
    }

    if !finished {
      // Flush any trailing buffered bytes from zlib state.
      while !finished {
        var produced = 0
        var status: Int32 = Z_OK
        stream.next_in = nil
        stream.avail_in = 0
        outBuffer.withUnsafeMutableBufferPointer { outPtr in
          stream.next_out = outPtr.baseAddress
          stream.avail_out = uInt(outPtr.count)
          status = inflate(&stream, Z_FINISH)
          produced = outPtr.count - Int(stream.avail_out)
        }
        if produced > 0 {
          totalOutput += UInt64(produced)
          if totalOutput > maxBytes {
            throw ZipArchiveError.entryTooLarge("ZIP entry exceeds safety limit.")
          }
          try outBuffer.withUnsafeBufferPointer { buf in
            let slice = UnsafeBufferPointer(start: buf.baseAddress, count: produced)
            try onChunk(slice)
          }
        }
        if status == Z_STREAM_END {
          finished = true
        } else if status == Z_BUF_ERROR && produced == 0 {
          break
        } else if status != Z_OK {
          throw ZipArchiveError.decompressionFailed(status)
        }
      }
    }
  }

  private func parseCentralDirectory() throws {
    guard fileSize >= 22 else {
      throw ZipArchiveError.invalidArchive("File is too small to be a valid ZIP archive.")
    }
    let tailSize = min(fileSize, UInt64(22 + 65535))
    let tailStart = fileSize - tailSize
    try handle.seek(toOffset: tailStart)
    guard let tailData = try handle.read(upToCount: Int(tailSize)), tailData.count == Int(tailSize) else {
      throw ZipArchiveError.invalidArchive("Could not read ZIP end-of-central-directory record.")
    }

    var eocdIndex: Int?
    var cursor = tailData.count - 22
    while cursor >= 0 {
      if readUInt32LE(tailData, at: cursor) == Self.eocdSignature {
        let commentLen = Int(readUInt16LE(tailData, at: cursor + 20))
        if cursor + 22 + commentLen == tailData.count {
          eocdIndex = cursor
          break
        }
      }
      if cursor == 0 { break }
      cursor -= 1
    }

    guard let eocdPos = eocdIndex else {
      throw ZipArchiveError.invalidArchive("ZIP end-of-central-directory signature not found.")
    }

    var entryCount = UInt64(readUInt16LE(tailData, at: eocdPos + 10))
    var cdSize = UInt64(readUInt32LE(tailData, at: eocdPos + 12))
    var cdOffset = UInt64(readUInt32LE(tailData, at: eocdPos + 16))

    if entryCount == 0xFFFF || cdSize == 0xFFFFFFFF || cdOffset == 0xFFFFFFFF {
      let eocdFileOffset = tailStart + UInt64(eocdPos)
      if eocdFileOffset >= 20 {
        try handle.seek(toOffset: eocdFileOffset - 20)
        if let locator = try handle.read(upToCount: 20),
           locator.count == 20,
           readUInt32LE(locator, at: 0) == Self.zip64LocatorSignature {
          let zip64EocdOffset = readUInt64LE(locator, at: 8)
          if zip64EocdOffset + 56 <= fileSize {
            try handle.seek(toOffset: zip64EocdOffset)
            if let z64 = try handle.read(upToCount: 56),
               z64.count == 56,
               readUInt32LE(z64, at: 0) == Self.zip64EocdSignature {
              entryCount = readUInt64LE(z64, at: 32)
              cdSize = readUInt64LE(z64, at: 40)
              cdOffset = readUInt64LE(z64, at: 48)
            }
          }
        }
      }
    }

    guard cdSize <= Self.maxCentralDirectoryBytes,
          cdOffset <= fileSize,
          cdSize <= fileSize - cdOffset
    else {
      throw ZipArchiveError.invalidArchive("ZIP central directory bounds are invalid.")
    }

    try handle.seek(toOffset: cdOffset)
    guard let cdData = try handle.read(upToCount: Int(cdSize)), cdData.count == Int(cdSize) else {
      throw ZipArchiveError.invalidArchive("Truncated ZIP central directory.")
    }

    var offset = 0
    var parsedCount: UInt64 = 0
    while offset + 46 <= cdData.count && parsedCount < entryCount {
      guard readUInt32LE(cdData, at: offset) == Self.centralHeaderSignature else {
        throw ZipArchiveError.invalidArchive("Invalid ZIP central directory entry signature.")
      }
      let flags = readUInt16LE(cdData, at: offset + 8)
      let method = readUInt16LE(cdData, at: offset + 10)
      var compressedSize = UInt64(readUInt32LE(cdData, at: offset + 20))
      var uncompressedSize = UInt64(readUInt32LE(cdData, at: offset + 24))
      let nameLen = Int(readUInt16LE(cdData, at: offset + 28))
      let extraLen = Int(readUInt16LE(cdData, at: offset + 30))
      let commentLen = Int(readUInt16LE(cdData, at: offset + 32))
      var localHeaderOffset = UInt64(readUInt32LE(cdData, at: offset + 42))

      let nameStart = offset + 46
      let extraStart = nameStart + nameLen
      let nextOffset = extraStart + extraLen + commentLen
      guard nextOffset <= cdData.count else {
        throw ZipArchiveError.invalidArchive("ZIP central directory entry extends past EOF.")
      }

      let nameSlice = cdData[nameStart..<extraStart]
      let name: String
      if (flags & 0x0800) != 0 {
        name = String(decoding: nameSlice, as: UTF8.self)
      } else {
        name = String(data: nameSlice, encoding: .utf8)
          ?? String(data: nameSlice, encoding: .isoLatin1)
          ?? String(decoding: nameSlice, as: UTF8.self)
      }

      if uncompressedSize == 0xFFFFFFFF || compressedSize == 0xFFFFFFFF || localHeaderOffset == 0xFFFFFFFF {
        applyZip64ExtraField(
          cdData: cdData,
          extraStart: extraStart,
          extraEnd: extraStart + extraLen,
          uncompressedSize: &uncompressedSize,
          compressedSize: &compressedSize,
          localHeaderOffset: &localHeaderOffset
        )
      }

      if !name.hasSuffix("/") {
        let normalized = T3PptxExtractor.normalizeZipPath(name)
        if !normalized.isEmpty && entriesByPath[normalized] == nil {
          let entry = DiskZipEntry(
            name: name,
            normalizedPath: normalized,
            flags: flags,
            compressionMethod: method,
            compressedSize: compressedSize,
            uncompressedSize: uncompressedSize,
            localHeaderOffset: localHeaderOffset
          )
          entriesByPath[normalized] = entry
          normalizedPaths.append(normalized)
        }
      }

      offset = nextOffset
      parsedCount += 1
    }
  }

  private func applyZip64ExtraField(
    cdData: Data,
    extraStart: Int,
    extraEnd: Int,
    uncompressedSize: inout UInt64,
    compressedSize: inout UInt64,
    localHeaderOffset: inout UInt64
  ) {
    var pos = extraStart
    while pos + 4 <= extraEnd {
      let headerId = readUInt16LE(cdData, at: pos)
      let dataSize = Int(readUInt16LE(cdData, at: pos + 2))
      let fieldStart = pos + 4
      let fieldEnd = fieldStart + dataSize
      guard fieldEnd <= extraEnd else { break }
      if headerId == 0x0001 {
        var fPos = fieldStart
        if uncompressedSize == 0xFFFFFFFF && fPos + 8 <= fieldEnd {
          uncompressedSize = readUInt64LE(cdData, at: fPos)
          fPos += 8
        }
        if compressedSize == 0xFFFFFFFF && fPos + 8 <= fieldEnd {
          compressedSize = readUInt64LE(cdData, at: fPos)
          fPos += 8
        }
        if localHeaderOffset == 0xFFFFFFFF && fPos + 8 <= fieldEnd {
          localHeaderOffset = readUInt64LE(cdData, at: fPos)
        }
        break
      }
      pos = fieldEnd
    }
  }

  private func readUInt16LE(_ data: Data, at offset: Int) -> UInt16 {
    let base = data.startIndex + offset
    return UInt16(data[base]) | (UInt16(data[base + 1]) << 8)
  }

  private func readUInt32LE(_ data: Data, at offset: Int) -> UInt32 {
    let base = data.startIndex + offset
    return UInt32(data[base])
      | (UInt32(data[base + 1]) << 8)
      | (UInt32(data[base + 2]) << 16)
      | (UInt32(data[base + 3]) << 24)
  }

  private func readUInt64LE(_ data: Data, at offset: Int) -> UInt64 {
    let lo = UInt64(readUInt32LE(data, at: offset))
    let hi = UInt64(readUInt32LE(data, at: offset + 4))
    return lo | (hi << 32)
  }
}
