// @effect-diagnostics nodeBuiltinImport:off - Synchronous SHA-256 hashing of embedded Swift helper source.
import * as NodeCrypto from "node:crypto";
import {
  DesktopStreamError,
  type DesktopParsecInfo,
  type DesktopStreamFocusWindowOutput,
  type DesktopStreamListSourcesOutput,
} from "@t3tools/contracts/desktopStream";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";

import * as ProcessRunner from "../processRunner.ts";
import {
  parseHelperFocusJson,
  parseHelperSourcesJson,
  spawnDesktopHelperStream,
  type DesktopCaptureBackend,
  type DesktopStreamStartOptions,
} from "./DesktopCaptureBackend.ts";

const MAC_DESKTOP_HELPER_SWIFT_SOURCE = String.raw`import Foundation
import CoreGraphics
import CoreImage
import CoreMedia
import ImageIO
import UniformTypeIdentifiers
import AppKit
import ApplicationServices
import ScreenCaptureKit

private let gcjpMagic: UInt32 = 0x47434A50 // "GCJP"

private func writeAll(_ fd: Int32, _ pointer: UnsafeRawPointer, _ count: Int) -> Bool {
    var written = 0
    while written < count {
        let n = Darwin.write(fd, pointer.advanced(by: written), count - written)
        if n > 0 {
            written += n
        } else if n == -1 && errno == EINTR {
            continue
        } else {
            return false
        }
    }
    return true
}

private let stderrLock = NSLock()
private func emitStderrJSON(_ object: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: object, options: []),
          var line = String(data: data, encoding: .utf8) else {
        return
    }
    line.append("\n")
    stderrLock.lock()
    defer { stderrLock.unlock() }
    line.utf8CString.withUnsafeBufferPointer { buf in
        guard let base = buf.baseAddress else { return }
        _ = writeAll(STDERR_FILENO, base, max(0, buf.count - 1))
    }
}

private let stdoutLock = NSLock()
private func writeGcjpFrame(width: Int, height: Int, jpegData: Data) -> Bool {
    guard width > 0, height > 0, width <= 65535, height <= 65535, !jpegData.isEmpty else {
        return true
    }
    var header = [UInt8](repeating: 0, count: 12)
    header[0] = UInt8((gcjpMagic >> 24) & 0xFF)
    header[1] = UInt8((gcjpMagic >> 16) & 0xFF)
    header[2] = UInt8((gcjpMagic >> 8) & 0xFF)
    header[3] = UInt8(gcjpMagic & 0xFF)
    let w = UInt16(width)
    let h = UInt16(height)
    header[4] = UInt8((w >> 8) & 0xFF)
    header[5] = UInt8(w & 0xFF)
    header[6] = UInt8((h >> 8) & 0xFF)
    header[7] = UInt8(h & 0xFF)
    let len = UInt32(jpegData.count)
    header[8] = UInt8((len >> 24) & 0xFF)
    header[9] = UInt8((len >> 16) & 0xFF)
    header[10] = UInt8((len >> 8) & 0xFF)
    header[11] = UInt8(len & 0xFF)

    stdoutLock.lock()
    defer { stdoutLock.unlock() }
    let headerOk = header.withUnsafeBytes { raw -> Bool in
        guard let base = raw.baseAddress else { return false }
        return writeAll(STDOUT_FILENO, base, raw.count)
    }
    if !headerOk { return false }
    return jpegData.withUnsafeBytes { raw -> Bool in
        guard let base = raw.baseAddress else { return false }
        return writeAll(STDOUT_FILENO, base, raw.count)
    }
}

private func isBlenderMatch(appName: String, title: String, bundleId: String?) -> Bool {
    if appName.localizedCaseInsensitiveContains("blender") { return true }
    if title.localizedCaseInsensitiveContains("blender") { return true }
    if let bid = bundleId, bid.localizedCaseInsensitiveContains("blender") { return true }
    return false
}

private func displayNamesById() -> [CGDirectDisplayID: String] {
    var result: [CGDirectDisplayID: String] = [:]
    let key = NSDeviceDescriptionKey("NSScreenNumber")
    for screen in NSScreen.screens {
        if let num = screen.deviceDescription[key] as? NSNumber {
            result[CGDirectDisplayID(num.uint32Value)] = screen.localizedName
        }
    }
    return result
}

private func displayScaleFactor(for displayId: CGDirectDisplayID) -> Double {
    let key = NSDeviceDescriptionKey("NSScreenNumber")
    for screen in NSScreen.screens {
        if let num = screen.deviceDescription[key] as? NSNumber,
           CGDirectDisplayID(num.uint32Value) == displayId {
            return max(1.0, Double(screen.backingScaleFactor))
        }
    }
    if let mode = CGDisplayCopyDisplayMode(displayId) {
        let bounds = CGDisplayBounds(displayId)
        if bounds.width > 0 {
            return max(1.0, Double(mode.pixelWidth) / Double(bounds.width))
        }
    }
    return 1.0
}

private func scaleFactorForRect(_ rect: CGRect) -> Double {
    let center = CGPoint(x: rect.midX, y: rect.midY)
    var displayIds = [CGDirectDisplayID](repeating: 0, count: 16)
    var displayCount: UInt32 = 0
    if CGGetActiveDisplayList(16, &displayIds, &displayCount) == .success {
        for i in 0..<Int(displayCount) {
            let did = displayIds[i]
            if CGDisplayBounds(did).contains(center) {
                return displayScaleFactor(for: did)
            }
        }
    }
    return displayScaleFactor(for: CGMainDisplayID())
}

private func scaledEvenDimensions(rawWidth: Double, rawHeight: Double, maxDim: Int) -> (Int, Int) {
    let safeW = max(2.0, rawWidth)
    let safeH = max(2.0, rawHeight)
    let maxSide = max(safeW, safeH)
    let scale = maxSide > Double(maxDim) ? Double(maxDim) / maxSide : 1.0
    var outW = max(2, Int((safeW * scale).rounded()))
    var outH = max(2, Int((safeH * scale).rounded()))
    if outW % 2 != 0 { outW = max(2, outW - 1) }
    if outH % 2 != 0 { outH = max(2, outH - 1) }
    return (outW, outH)
}

private func runSourcesCommand() -> Int32 {
    let screenRecording = CGPreflightScreenCaptureAccess() ? "granted" : "denied"
    let accessibility = AXIsProcessTrusted() ? "granted" : "denied"
    let mainDisplayId = CGMainDisplayID()
    let screenNames = displayNamesById()

    var displaySources: [[String: Any]] = []
    var displayIds = [CGDirectDisplayID](repeating: 0, count: 32)
    var displayCount: UInt32 = 0
    if CGGetActiveDisplayList(32, &displayIds, &displayCount) == .success {
        for idx in 0..<Int(displayCount) {
            let did = displayIds[idx]
            let bounds = CGDisplayBounds(did)
            let isPrimary = (did == mainDisplayId)
            let title = screenNames[did] ?? (isPrimary ? "Main Display" : "Display \(idx + 1)")
            displaySources.append([
                "id": String(did),
                "kind": "display",
                "title": title,
                "appName": "macOS",
                "bounds": [
                    "x": Double(bounds.origin.x),
                    "y": Double(bounds.origin.y),
                    "width": Double(bounds.size.width),
                    "height": Double(bounds.size.height),
                ],
                "isPrimary": isPrimary,
                "displayIndex": idx,
            ])
        }
    }
    displaySources.sort { lhs, rhs in
        let lp = (lhs["isPrimary"] as? Bool) ?? false
        let rp = (rhs["isPrimary"] as? Bool) ?? false
        if lp != rp { return lp }
        let li = (lhs["displayIndex"] as? Int) ?? 0
        let ri = (rhs["displayIndex"] as? Int) ?? 0
        return li < ri
    }

    var blenderWindows: [[String: Any]] = []
    var otherWindows: [[String: Any]] = []
    let excludedOwners: Set<String> = ["Window Server", "WindowManager", "Dock", "Control Center"]

    if let rawList = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] {
        var bundleCache: [pid_t: String] = [:]
        for info in rawList {
            let layer = (info[kCGWindowLayer as String] as? Int) ?? 0
            if layer != 0 { continue }
            let alpha = (info[kCGWindowAlpha as String] as? Double) ?? 1.0
            if alpha <= 0.0 { continue }
            guard let windowNumber = info[kCGWindowNumber as String] as? UInt32,
                  let boundsDict = info[kCGWindowBounds as String] as? NSDictionary,
                  let bounds = CGRect(dictionaryRepresentation: boundsDict),
                  bounds.width >= 120.0,
                  bounds.height >= 80.0 else {
                continue
            }
            let ownerName = ((info[kCGWindowOwnerName as String] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if ownerName.isEmpty || excludedOwners.contains(ownerName) { continue }
            let rawTitle = ((info[kCGWindowName as String] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if rawTitle == "Window" && ownerName.localizedCaseInsensitiveContains("screencapture") {
                continue
            }
            let pid = (info[kCGWindowOwnerPID as String] as? pid_t) ?? 0
            var bundleId: String? = bundleCache[pid]
            if bundleId == nil && pid > 0 {
                if let app = NSRunningApplication(processIdentifier: pid), let bid = app.bundleIdentifier {
                    bundleCache[pid] = bid
                    bundleId = bid
                }
            }
            let title = rawTitle.isEmpty ? ownerName : rawTitle
            let blender = isBlenderMatch(appName: ownerName, title: title, bundleId: bundleId)
            var entry: [String: Any] = [
                "id": String(windowNumber),
                "kind": "window",
                "title": title,
                "appName": ownerName,
                "processId": Int(pid),
                "bounds": [
                    "x": Double(bounds.origin.x),
                    "y": Double(bounds.origin.y),
                    "width": Double(bounds.size.width),
                    "height": Double(bounds.size.height),
                ],
                "isBlender": blender,
            ]
            if let bid = bundleId {
                entry["bundleId"] = bid
            }
            if blender {
                blenderWindows.append(entry)
            } else {
                otherWindows.append(entry)
            }
        }
    }

    let allSources = displaySources + blenderWindows + otherWindows
    let payload: [String: Any] = [
        "screenRecordingPermission": screenRecording,
        "accessibilityPermission": accessibility,
        "sources": allSources,
    ]
    if let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
       let json = String(data: data, encoding: .utf8) {
        print(json)
        return 0
    }
    return 1
}

private func findWindowOwnerPid(windowId: CGWindowID) -> pid_t? {
    guard let list = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as? [[String: Any]] else {
        return nil
    }
    for info in list {
        if let num = info[kCGWindowNumber as String] as? UInt32, num == windowId {
            if let pid = info[kCGWindowOwnerPID as String] as? pid_t {
                return pid
            }
        }
    }
    return nil
}

private func findWindowBounds(windowId: CGWindowID) -> CGRect? {
    guard let list = CGWindowListCopyWindowInfo([.optionIncludingWindow], windowId) as? [[String: Any]],
          let info = list.first,
          let boundsDict = info[kCGWindowBounds as String] as? NSDictionary,
          let bounds = CGRect(dictionaryRepresentation: boundsDict),
          bounds.width > 0, bounds.height > 0 else {
        return nil
    }
    return bounds
}

private func focusWindowById(_ windowId: CGWindowID) -> Bool {
    guard let pid = findWindowOwnerPid(windowId: windowId),
          let app = NSRunningApplication(processIdentifier: pid) else {
        return false
    }
    let activated = app.activate(options: [.activateAllWindows])
    if AXIsProcessTrusted() {
        let axApp = AXUIElementCreateApplication(pid)
        var windowsRef: CFTypeRef?
        if AXUIElementCopyAttributeValue(axApp, kAXWindowsAttribute as CFString, &windowsRef) == .success,
           let axWindows = windowsRef as? [AXUIElement] {
            if let targetBounds = findWindowBounds(windowId: windowId) {
                for axWin in axWindows {
                    var posRef: CFTypeRef?
                    var sizeRef: CFTypeRef?
                    var pos = CGPoint.zero
                    var size = CGSize.zero
                    if AXUIElementCopyAttributeValue(axWin, kAXPositionAttribute as CFString, &posRef) == .success,
                       AXUIElementCopyAttributeValue(axWin, kAXSizeAttribute as CFString, &sizeRef) == .success,
                       let pv = posRef, let sv = sizeRef,
                       CFGetTypeID(pv) == AXValueGetTypeID(),
                       CFGetTypeID(sv) == AXValueGetTypeID() {
                        AXValueGetValue(pv as! AXValue, .cgPoint, &pos)
                        AXValueGetValue(sv as! AXValue, .cgSize, &size)
                        if abs(pos.x - targetBounds.origin.x) < 4 && abs(pos.y - targetBounds.origin.y) < 4 &&
                           abs(size.width - targetBounds.width) < 4 && abs(size.height - targetBounds.height) < 4 {
                            AXUIElementPerformAction(axWin, kAXRaiseAction as CFString)
                            AXUIElementSetAttributeValue(axWin, kAXMainAttribute as CFString, kCFBooleanTrue)
                            break
                        }
                    }
                }
            } else if let first = axWindows.first {
                AXUIElementPerformAction(first, kAXRaiseAction as CFString)
            }
        }
    }
    return activated
}

private func runFocusCommand(_ idString: String) -> Int32 {
    guard let rawId = UInt32(idString) else {
        print("{\"ok\":false}")
        return 0
    }
    let ok = focusWindowById(CGWindowID(rawId))
    print(ok ? "{\"ok\":true}" : "{\"ok\":false}")
    return 0
}

private func macKeyCode(for key: String) -> (CGKeyCode, Bool)? {
    let lower = key.lowercased()
    let isUpperAlpha = key.count == 1 && key >= "A" && key <= "Z"
    let map: [String: CGKeyCode] = [
        "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
        "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17,
        "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26,
        "-": 27, "8": 28, "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35,
        "enter": 36, "return": 36, "l": 37, "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42,
        ",": 43, "/": 44, "n": 45, "m": 46, ".": 47, "tab": 48, "space": 49, " ": 49,
        "\u{60}": 50, "backspace": 51, "escape": 53,
        "numpaddecimal": 65, "numpadmultiply": 67, "numpadadd": 69, "numpaddivide": 75,
        "numpadenter": 76, "numpadsubtract": 78,
        "numpad0": 82, "numpad1": 83, "numpad2": 84, "numpad3": 85, "numpad4": 86,
        "numpad5": 87, "numpad6": 88, "numpad7": 89, "numpad8": 91, "numpad9": 92,
        "f5": 96, "f6": 97, "f7": 98, "f3": 99, "f8": 100, "f9": 101, "f11": 103,
        "f10": 109, "f12": 111, "home": 115, "pageup": 116, "delete": 117,
        "f4": 118, "end": 119, "f2": 120, "pagedown": 121, "f1": 122,
        "arrowleft": 123, "arrowright": 124, "arrowdown": 125, "arrowup": 126,
    ]
    guard let code = map[lower] else { return nil }
    return (code, isUpperAlpha)
}

private func cgFlags(from modifiers: [String: Any]?, forceShift: Bool = false) -> CGEventFlags {
    var flags: CGEventFlags = []
    if forceShift || (modifiers?["shift"] as? Bool) == true { flags.insert(.maskShift) }
    if (modifiers?["ctrl"] as? Bool) == true { flags.insert(.maskControl) }
    if (modifiers?["alt"] as? Bool) == true { flags.insert(.maskAlternate) }
    if (modifiers?["meta"] as? Bool) == true { flags.insert(.maskCommand) }
    return flags
}

private final class InputController: @unchecked Sendable {
    private let kind: String
    private let targetId: UInt32
    private var cachedBounds: CGRect
    private var lastBoundsRefresh: CFAbsoluteTime = 0
    private var activeButton: CGMouseButton? = nil
    private var warnedAccessibility = false
    private let lock = NSLock()

    init(kind: String, targetId: UInt32, initialBounds: CGRect) {
        self.kind = kind
        self.targetId = targetId
        self.cachedBounds = initialBounds
    }

    private func currentBounds() -> CGRect {
        let now = CFAbsoluteTimeGetCurrent()
        if now - lastBoundsRefresh > 0.2 {
            lastBoundsRefresh = now
            if kind == "display" {
                let bounds = CGDisplayBounds(CGDirectDisplayID(targetId))
                if bounds.width > 0 && bounds.height > 0 {
                    cachedBounds = bounds
                }
            } else if let bounds = findWindowBounds(windowId: CGWindowID(targetId)) {
                cachedBounds = bounds
            }
        }
        return cachedBounds
    }

    private func ensureAccessibilityNotice() {
        if !warnedAccessibility && !AXIsProcessTrusted() {
            warnedAccessibility = true
            emitStderrJSON([
                "type": "permission_denied",
                "permission": "accessibility",
                "message": "Accessibility permission is required in macOS System Settings -> Privacy & Security -> Accessibility for remote mouse and keyboard control.",
            ])
        }
    }

    private func mapPoint(nx: Double, ny: Double) -> CGPoint {
        let b = currentBounds()
        let clampedX = min(1.0, max(0.0, nx))
        let clampedY = min(1.0, max(0.0, ny))
        return CGPoint(
            x: b.origin.x + clampedX * b.size.width,
            y: b.origin.y + clampedY * b.size.height
        )
    }

    func handleCommand(_ dict: [String: Any], onConfigure: (Int?, Int?, Double?) -> Void) {
        guard let type = dict["type"] as? String else { return }
        if type == "configure" {
            let fps = (dict["fps"] as? NSNumber)?.intValue
            let maxDim = (dict["maxDim"] as? NSNumber)?.intValue
            let quality = (dict["quality"] as? NSNumber)?.doubleValue
            onConfigure(fps, maxDim, quality)
            return
        }

        lock.lock()
        defer { lock.unlock() }

        if type == "focus" {
            if kind == "window" {
                _ = focusWindowById(CGWindowID(targetId))
            }
            return
        }

        ensureAccessibilityNotice()

        switch type {
        case "mouse":
            guard let action = dict["action"] as? String,
                  let nx = (dict["x"] as? NSNumber)?.doubleValue,
                  let ny = (dict["y"] as? NSNumber)?.doubleValue else {
                return
            }
            let point = mapPoint(nx: nx, ny: ny)
            let buttonName = (dict["button"] as? String) ?? "left"
            let clickCount = max(1, min(5, (dict["clickCount"] as? NSNumber)?.intValue ?? 1))
            let flags = cgFlags(from: dict["modifiers"] as? [String: Any])

            let cgButton: CGMouseButton
            switch buttonName {
            case "middle": cgButton = .center
            case "right": cgButton = .right
            default: cgButton = .left
            }

            var eventType: CGEventType
            var buttonForEvent = cgButton
            switch action {
            case "down":
                activeButton = cgButton
                switch cgButton {
                case .left: eventType = .leftMouseDown
                case .right: eventType = .rightMouseDown
                default: eventType = .otherMouseDown
                }
            case "up":
                activeButton = nil
                switch cgButton {
                case .left: eventType = .leftMouseUp
                case .right: eventType = .rightMouseUp
                default: eventType = .otherMouseUp
                }
            default: // "move"
                if let pressed = activeButton {
                    buttonForEvent = pressed
                    switch pressed {
                    case .left: eventType = .leftMouseDragged
                    case .right: eventType = .rightMouseDragged
                    default: eventType = .otherMouseDragged
                    }
                } else {
                    buttonForEvent = .left
                    eventType = .mouseMoved
                }
            }

            if let event = CGEvent(mouseEventSource: nil, mouseType: eventType, mouseCursorPosition: point, mouseButton: buttonForEvent) {
                event.flags = flags
                if action == "down" || action == "up" {
                    event.setIntegerValueField(.mouseEventClickState, value: Int64(clickCount))
                }
                if buttonForEvent == .center {
                    event.setIntegerValueField(.mouseEventButtonNumber, value: 2)
                }
                event.post(tap: .cghidEventTap)
            }

        case "wheel":
            guard let nx = (dict["x"] as? NSNumber)?.doubleValue,
                  let ny = (dict["y"] as? NSNumber)?.doubleValue,
                  let dx = (dict["deltaX"] as? NSNumber)?.doubleValue,
                  let dy = (dict["deltaY"] as? NSNumber)?.doubleValue else {
                return
            }
            let point = mapPoint(nx: nx, ny: ny)
            let flags = cgFlags(from: dict["modifiers"] as? [String: Any])
            if activeButton == nil,
               let move = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left) {
                move.flags = flags
                move.post(tap: .cghidEventTap)
            }
            let wheelY = Int32(max(-5000.0, min(5000.0, (-dy).rounded())))
            let wheelX = Int32(max(-5000.0, min(5000.0, (-dx).rounded())))
            if let scroll = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: wheelY, wheel2: wheelX, wheel3: 0) {
                scroll.location = point
                scroll.flags = flags
                scroll.post(tap: .cghidEventTap)
            }

        case "key":
            guard let action = dict["action"] as? String,
                  let key = dict["key"] as? String,
                  let (keyCode, forceShift) = macKeyCode(for: key) else {
                return
            }
            let flags = cgFlags(from: dict["modifiers"] as? [String: Any], forceShift: forceShift)
            func postKey(_ isDown: Bool) {
                if let event = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: isDown) {
                    event.flags = flags
                    event.post(tap: .cghidEventTap)
                }
            }
            switch action {
            case "down": postKey(true)
            case "up": postKey(false)
            default:
                postKey(true)
                postKey(false)
            }

        case "text":
            guard let text = dict["text"] as? String, !text.isEmpty else { return }
            let utf16 = Array(text.utf16)
            var index = 0
            while index < utf16.count {
                let end = min(index + 16, utf16.count)
                let slice = Array(utf16[index..<end])
                if let down = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: true),
                   let up = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: false) {
                    slice.withUnsafeBufferPointer { ptr in
                        if let base = ptr.baseAddress {
                            down.keyboardSetUnicodeString(stringLength: slice.count, unicodeString: base)
                            up.keyboardSetUnicodeString(stringLength: slice.count, unicodeString: base)
                        }
                    }
                    down.post(tap: .cghidEventTap)
                    up.post(tap: .cghidEventTap)
                }
                index = end
            }

        default:
            break
        }
    }
}

private final class StreamCaptureOutput: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    private let ciContext = CIContext(options: [.useSoftwareRenderer: false])
    private let stateLock = NSLock()
    private var jpegQuality: Double
    private var lastWidth = 0
    private var lastHeight = 0

    init(quality: Double) {
        self.jpegQuality = quality
    }

    func updateQuality(_ quality: Double) {
        stateLock.lock()
        jpegQuality = max(0.4, min(0.9, quality))
        stateLock.unlock()
    }

    func currentQuality() -> Double {
        stateLock.lock()
        defer { stateLock.unlock() }
        return jpegQuality
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, sampleBuffer.isValid else { return }
        if let attachmentsArray = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
           let attachments = attachmentsArray.first,
           let statusRaw = attachments[.status] as? Int,
           let status = SCFrameStatus(rawValue: statusRaw),
           status != .complete {
            return
        }
        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        let ciImage = CIImage(cvPixelBuffer: pixelBuffer)
        let extent = ciImage.extent
        guard extent.width > 0, extent.height > 0,
              let cgImage = ciContext.createCGImage(ciImage, from: extent) else {
            return
        }
        let mutableData = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            mutableData as CFMutableData,
            UTType.jpeg.identifier as CFString,
            1,
            nil
        ) else {
            return
        }
        let options: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: currentQuality()]
        CGImageDestinationAddImage(destination, cgImage, options as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { return }

        let w = cgImage.width
        let h = cgImage.height
        stateLock.lock()
        let changed = (w != lastWidth || h != lastHeight)
        if changed {
            lastWidth = w
            lastHeight = h
        }
        stateLock.unlock()
        if changed {
            emitStderrJSON(["type": "meta", "width": w, "height": h])
        }
        if !writeGcjpFrame(width: w, height: h, jpegData: mutableData as Data) {
            exit(0)
        }
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        emitStderrJSON([
            "type": "source_closed",
            "message": "Screen capture stream stopped.",
        ])
        exit(0)
    }
}

private final class FallbackScreenCapture: @unchecked Sendable {
    private let kind: String
    private let targetId: UInt32
    private let lock = NSLock()
    private var fps: Int
    private var maxDim: Int
    private var quality: Double
    private var lastWidth = 0
    private var lastHeight = 0

    init(kind: String, targetId: UInt32, fps: Int, maxDim: Int, quality: Double) {
        self.kind = kind
        self.targetId = targetId
        self.fps = fps
        self.maxDim = maxDim
        self.quality = quality
    }

    func configure(fps: Int?, maxDim: Int?, quality: Double?) {
        lock.lock()
        if let f = fps { self.fps = max(1, min(30, f)) }
        if let d = maxDim { self.maxDim = max(320, min(1920, d)) }
        if let q = quality { self.quality = max(0.4, min(0.9, q)) }
        lock.unlock()
    }

    func startLoop() {
        let queue = DispatchQueue(label: "glasscode.desktopStream.fallback")
        queue.async { [weak self] in
            guard let self else { return }
            let tempPath = NSTemporaryDirectory() + "glasscode-cap-\(ProcessInfo.processInfo.processIdentifier).jpg"
            defer { try? FileManager.default.removeItem(atPath: tempPath) }
            while true {
                self.lock.lock()
                let curFps = self.fps
                let curMaxDim = self.maxDim
                let curQuality = self.quality
                self.lock.unlock()

                let start = CFAbsoluteTimeGetCurrent()
                let proc = Process()
                proc.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
                if self.kind == "window" {
                    proc.arguments = ["-x", "-o", "-l", String(self.targetId), "-t", "jpg", tempPath]
                } else {
                    let bounds = CGDisplayBounds(CGDirectDisplayID(self.targetId))
                    let rectArg = "\(Int(bounds.origin.x)),\(Int(bounds.origin.y)),\(Int(bounds.size.width)),\(Int(bounds.size.height))"
                    proc.arguments = ["-x", "-R", rectArg, "-t", "jpg", tempPath]
                }
                proc.standardOutput = FileHandle.nullDevice
                proc.standardError = FileHandle.nullDevice
                do {
                    try proc.run()
                    proc.waitUntilExit()
                } catch {
                    Thread.sleep(forTimeInterval: 0.25)
                    continue
                }
                if proc.terminationStatus == 0,
                   let data = try? Data(contentsOf: URL(fileURLWithPath: tempPath)),
                   let source = CGImageSourceCreateWithData(data as CFData, nil) {
                    let thumbOpts: [CFString: Any] = [
                        kCGImageSourceCreateThumbnailFromImageAlways: true,
                        kCGImageSourceThumbnailMaxPixelSize: curMaxDim,
                        kCGImageSourceCreateThumbnailWithTransform: true,
                    ]
                    if let image = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbOpts as CFDictionary) {
                        let outData = NSMutableData()
                        if let dest = CGImageDestinationCreateWithData(outData as CFMutableData, UTType.jpeg.identifier as CFString, 1, nil) {
                            CGImageDestinationAddImage(dest, image, [kCGImageDestinationLossyCompressionQuality: curQuality] as CFDictionary)
                            if CGImageDestinationFinalize(dest) {
                                let w = image.width
                                let h = image.height
                                if w != self.lastWidth || h != self.lastHeight {
                                    self.lastWidth = w
                                    self.lastHeight = h
                                    emitStderrJSON(["type": "meta", "width": w, "height": h])
                                }
                                if !writeGcjpFrame(width: w, height: h, jpegData: outData as Data) {
                                    exit(0)
                                }
                            }
                        }
                    }
                }
                let elapsed = CFAbsoluteTimeGetCurrent() - start
                let interval = 1.0 / Double(max(1, curFps))
                if elapsed < interval {
                    Thread.sleep(forTimeInterval: interval - elapsed)
                }
            }
        }
    }
}

private func startStdinReader(controller: InputController, onConfigure: @escaping @Sendable (Int?, Int?, Double?) -> Void) {
    let queue = DispatchQueue(label: "glasscode.desktopStream.stdin")
    queue.async {
        while let line = readLine(strippingNewline: true) {
            if line.isEmpty { continue }
            guard let data = line.data(using: .utf8),
                  let obj = try? JSONSerialization.jsonObject(with: data, options: []),
                  let dict = obj as? [String: Any] else {
                continue
            }
            controller.handleCommand(dict, onConfigure: onConfigure)
        }
        exit(0)
    }
}

private final class StreamConfigState: @unchecked Sendable {
    private let lock = NSLock()
    private var fps: Int
    private var maxDim: Int

    init(fps: Int, maxDim: Int) {
        self.fps = fps
        self.maxDim = maxDim
    }

    func update(fps newFps: Int?, maxDim newMaxDim: Int?) -> (Int, Int) {
        lock.lock()
        defer { lock.unlock() }
        if let f = newFps { fps = max(1, min(30, f)) }
        if let d = newMaxDim { maxDim = max(320, min(1920, d)) }
        return (fps, maxDim)
    }
}

private func runStreamCommand(_ args: [String]) -> Int32 {
    signal(SIGPIPE, SIG_IGN)

    var kind = "display"
    var idString = ""
    var fps = 15
    var maxDim = 1280
    var quality = 0.72

    var i = 0
    while i < args.count {
        let arg = args[i]
        if i + 1 < args.count {
            switch arg {
            case "--kind": kind = args[i + 1]; i += 2; continue
            case "--id": idString = args[i + 1]; i += 2; continue
            case "--fps": fps = max(1, min(30, Int(args[i + 1]) ?? fps)); i += 2; continue
            case "--max-dim": maxDim = max(320, min(1920, Int(args[i + 1]) ?? maxDim)); i += 2; continue
            case "--quality": quality = max(0.4, min(0.9, Double(args[i + 1]) ?? quality)); i += 2; continue
            default: break
            }
        }
        i += 1
    }

    guard kind == "display" || kind == "window", let targetId = UInt32(idString) else {
        emitStderrJSON([
            "type": "error",
            "code": "source_not_found",
            "message": "Invalid desktop capture source identifier.",
        ])
        return 3
    }

    if !CGPreflightScreenCaptureAccess() {
        emitStderrJSON([
            "type": "permission_denied",
            "permission": "screenRecording",
            "message": "Screen Recording permission is required in macOS System Settings -> Privacy & Security -> Screen & System Audio Recording.",
        ])
        return 2
    }

    let contentSem = DispatchSemaphore(value: 0)
    var fetchedContent: SCShareableContent?
    var fetchError: Error?
    SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: false) { content, error in
        fetchedContent = content
        fetchError = error
        contentSem.signal()
    }
    contentSem.wait()

    guard let content = fetchedContent, fetchError == nil else {
        emitStderrJSON([
            "type": "permission_denied",
            "permission": "screenRecording",
            "message": "Could not query macOS ScreenCaptureKit content. Ensure Screen Recording permission is granted.",
        ])
        return 2
    }

    let filter: SCContentFilter
    let rawWidth: Double
    let rawHeight: Double
    let initialBounds: CGRect

    if kind == "display" {
        guard let scDisplay = content.displays.first(where: { $0.displayID == CGDirectDisplayID(targetId) }) else {
            emitStderrJSON([
                "type": "error",
                "code": "source_not_found",
                "message": "Display \(targetId) was not found.",
            ])
            return 3
        }
        filter = SCContentFilter(display: scDisplay, excludingWindows: [])
        let scale = displayScaleFactor(for: scDisplay.displayID)
        initialBounds = CGDisplayBounds(scDisplay.displayID)
        rawWidth = Double(scDisplay.width) * scale
        rawHeight = Double(scDisplay.height) * scale
    } else {
        guard let scWindow = content.windows.first(where: { $0.windowID == CGWindowID(targetId) }) else {
            emitStderrJSON([
                "type": "error",
                "code": "source_not_found",
                "message": "Window \(targetId) was not found.",
            ])
            return 3
        }
        filter = SCContentFilter(desktopIndependentWindow: scWindow)
        initialBounds = findWindowBounds(windowId: scWindow.windowID) ?? scWindow.frame
        let scale = scaleFactorForRect(initialBounds)
        rawWidth = Double(max(1.0, scWindow.frame.width)) * scale
        rawHeight = Double(max(1.0, scWindow.frame.height)) * scale
    }

    let makeStreamConfig: @Sendable (Int, Int) -> SCStreamConfiguration = { targetFps, targetMaxDim in
        let (w, h) = scaledEvenDimensions(rawWidth: rawWidth, rawHeight: rawHeight, maxDim: targetMaxDim)
        let cfg = SCStreamConfiguration()
        cfg.width = w
        cfg.height = h
        cfg.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(max(1, min(30, targetFps))))
        cfg.pixelFormat = kCVPixelFormatType_32BGRA
        cfg.showsCursor = true
        cfg.queueDepth = 3
        return cfg
    }

    let output = StreamCaptureOutput(quality: quality)
    let stream = SCStream(filter: filter, configuration: makeStreamConfig(fps, maxDim), delegate: output)
    let captureQueue = DispatchQueue(label: "glasscode.desktopStream.capture", qos: .userInteractive)
    let inputController = InputController(kind: kind, targetId: targetId, initialBounds: initialBounds)

    var scStarted = false
    do {
        try stream.addStreamOutput(output, type: .screen, sampleHandlerQueue: captureQueue)
        let startSem = DispatchSemaphore(value: 0)
        var startErr: Error?
        stream.startCapture { err in
            startErr = err
            startSem.signal()
        }
        startSem.wait()
        if startErr == nil {
            scStarted = true
        }
    } catch {
        scStarted = false
    }

    let configState = StreamConfigState(fps: fps, maxDim: maxDim)

    if scStarted {
        startStdinReader(controller: inputController) { newFps, newMaxDim, newQuality in
            if let q = newQuality {
                output.updateQuality(q)
            }
            let (targetFps, targetMaxDim) = configState.update(fps: newFps, maxDim: newMaxDim)
            if newFps != nil || newMaxDim != nil {
                stream.updateConfiguration(makeStreamConfig(targetFps, targetMaxDim)) { _ in }
            }
        }
    } else {
        let fallback = FallbackScreenCapture(kind: kind, targetId: targetId, fps: fps, maxDim: maxDim, quality: quality)
        fallback.startLoop()
        startStdinReader(controller: inputController) { newFps, newMaxDim, newQuality in
            fallback.configure(fps: newFps, maxDim: newMaxDim, quality: newQuality)
        }
    }

    let sigTermSource = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
    signal(SIGTERM, SIG_IGN)
    sigTermSource.setEventHandler {
        if scStarted {
            let stopSem = DispatchSemaphore(value: 0)
            stream.stopCapture { _ in stopSem.signal() }
            _ = stopSem.wait(timeout: .now() + 0.5)
        }
        exit(0)
    }
    sigTermSource.resume()

    dispatchMain()
}

let arguments = Array(CommandLine.arguments.dropFirst())
guard let command = arguments.first else {
    emitStderrJSON(["type": "error", "code": "invalid_command", "message": "Missing subcommand."])
    exit(1)
}

switch command {
case "sources":
    exit(runSourcesCommand())
case "focus":
    let target = arguments.count > 1 ? arguments[1] : ""
    exit(runFocusCommand(target))
case "stream":
    exit(runStreamCommand(Array(arguments.dropFirst())))
default:
    emitStderrJSON(["type": "error", "code": "invalid_command", "message": "Unknown subcommand."])
    exit(1)
}
`;

function macHelperSourceHash(): string {
  return NodeCrypto.createHash("sha256")
    .update(MAC_DESKTOP_HELPER_SWIFT_SOURCE)
    .digest("hex")
    .slice(0, 16);
}

export function macHelperBinaryName(): string {
  return `glasscode-mac-desktop-helper-${macHelperSourceHash()}`;
}

export const makeMacDesktopCaptureBackend = Effect.fn("desktopStream.makeMacBackend")(function* (
  cacheDir: string,
): Effect.fn.Return<
  DesktopCaptureBackend,
  never,
  FileSystem.FileSystem | Path.Path | ProcessRunner.ProcessRunner
> {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const compileSemaphore = yield* Semaphore.make(1);

  const hash = macHelperSourceHash();
  const binaryPath = path.join(cacheDir, `glasscode-mac-desktop-helper-${hash}`);
  const sourcePath = path.join(cacheDir, `glasscode-mac-desktop-helper-${hash}.swift`);

  const ensureCompiled = Effect.fn("desktopStream.mac.ensureCompiled")(function* () {
    return yield* compileSemaphore.withPermits(1)(
      Effect.gen(function* () {
        const exists = yield* fs.exists(binaryPath).pipe(Effect.orElseSucceed(() => false));
        if (exists) return binaryPath;

        yield* fs.makeDirectory(cacheDir, { recursive: true }).pipe(
          Effect.mapError(
            (cause) =>
              new DesktopStreamError({
                operation: "stream",
                reason: "helper_compile_failed",
                cause,
              }),
          ),
        );

        yield* fs.writeFileString(sourcePath, MAC_DESKTOP_HELPER_SWIFT_SOURCE).pipe(
          Effect.mapError(
            (cause) =>
              new DesktopStreamError({
                operation: "stream",
                reason: "helper_compile_failed",
                cause,
              }),
          ),
        );

        const tempBinaryPath = `${binaryPath}.tmp-${process.pid}-${NodeCrypto.randomBytes(4).toString("hex")}`;
        const compileResult = yield* processRunner
          .run({
            command: "/usr/bin/swiftc",
            args: ["-O", sourcePath, "-o", tempBinaryPath],
            timeout: "90 seconds",
          })
          .pipe(
            Effect.mapError(
              (cause) =>
                new DesktopStreamError({
                  operation: "stream",
                  reason: "helper_compile_failed",
                  cause,
                }),
            ),
          );

        if (compileResult.code !== 0) {
          yield* fs.remove(tempBinaryPath).pipe(Effect.ignore);
          return yield* new DesktopStreamError({
            operation: "stream",
            reason: "helper_compile_failed",
            ...(compileResult.code === null ? {} : { exitCode: compileResult.code }),
            cause: compileResult.stderr,
          });
        }

        yield* fs.chmod(tempBinaryPath, 0o700).pipe(Effect.ignore);
        yield* fs.rename(tempBinaryPath, binaryPath).pipe(
          Effect.mapError(
            (cause) =>
              new DesktopStreamError({
                operation: "stream",
                reason: "helper_compile_failed",
                cause,
              }),
          ),
        );

        return binaryPath;
      }),
    );
  });

  const listSources = Effect.fn("desktopStream.mac.listSources")(function* (
    parsec: DesktopParsecInfo,
  ): Effect.fn.Return<DesktopStreamListSourcesOutput, DesktopStreamError> {
    const helper = yield* ensureCompiled();
    const result = yield* processRunner
      .run({
        command: helper,
        args: ["sources"],
        timeout: "10 seconds",
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new DesktopStreamError({
              operation: "listSources",
              reason: "helper_failed",
              cause,
            }),
        ),
      );

    if (result.code !== 0) {
      return yield* new DesktopStreamError({
        operation: "listSources",
        reason: "helper_failed",
        ...(result.code === null ? {} : { exitCode: result.code }),
        cause: result.stderr,
      });
    }

    const parsed = parseHelperSourcesJson(result.stdout);
    if (parsed === null) {
      return yield* new DesktopStreamError({
        operation: "listSources",
        reason: "helper_failed",
        cause: "Invalid JSON from macOS desktop helper.",
      });
    }

    return {
      sources: parsed.sources,
      capabilities: {
        supported: true,
        platform: "darwin",
        canCaptureDisplays: true,
        canCaptureWindows: true,
        canControlInput: parsed.accessibilityPermission !== "denied",
        screenRecordingPermission: parsed.screenRecordingPermission,
        accessibilityPermission: parsed.accessibilityPermission,
        preferredEncoding: "jpeg",
        parsec,
      },
    };
  });

  const focusWindow = Effect.fn("desktopStream.mac.focusWindow")(function* (
    sourceId: string,
  ): Effect.fn.Return<DesktopStreamFocusWindowOutput, DesktopStreamError> {
    const helper = yield* ensureCompiled();
    const result = yield* processRunner
      .run({
        command: helper,
        args: ["focus", sourceId],
        timeout: "10 seconds",
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new DesktopStreamError({
              operation: "focusWindow",
              reason: "helper_failed",
              cause,
            }),
        ),
      );

    if (result.code !== 0) {
      return yield* new DesktopStreamError({
        operation: "focusWindow",
        reason: "helper_failed",
        ...(result.code === null ? {} : { exitCode: result.code }),
        cause: result.stderr,
      });
    }

    return parseHelperFocusJson(result.stdout) ?? { ok: false };
  });

  const startStream = Effect.fn("desktopStream.mac.startStream")(function* (
    options: DesktopStreamStartOptions,
  ) {
    const helper = yield* ensureCompiled();
    return yield* spawnDesktopHelperStream(helper, options);
  });

  return {
    platform: "darwin",
    listSources,
    focusWindow,
    startStream,
  };
});
