import Darwin
import ExpoModulesCore
import Foundation
import UIKit

private struct DiscoveredAddress: Sendable {
  let address: String
  let interfaceName: String
  let kind: String
}

private struct NetworkSnapshot: Sendable {
  let lanIp: String?
  let tailscaleIp: String?
  let addresses: [DiscoveredAddress]
}

private struct IosDeviceSnapshot: Sendable {
  let model: String
  let osVersion: String
  let batteryLevel: Int?
  let isCharging: Bool
  let screenWidth: Int
  let screenHeight: Int
  let density: Double
}

private let iosUnsupportedAutomationMessage =
  "iOS does not allow cross-app accessibility automation."

private let iosUnsupportedHostMessage =
  "Embedded mobile host server is only supported on Android."

private let iosAllowedUrlSchemes: Set<String> = ["http", "https"]

private let iosBlockedUrlSchemes: Set<String> = [
  "file",
  "javascript",
  "data",
  "shortcuts",
  "facetime",
  "facetime-audio",
  "tel",
  "sms",
]

public final class T3MobileHostModule: Module {
  public func definition() -> ModuleDefinition {
    Name("T3MobileHost")

    Events(
      "onHttpRequest",
      "onWsOpen",
      "onWsMessage",
      "onWsClose",
      "onServerStatusChanged"
    )

    AsyncFunction("startServer") { (_: Int?) -> [String: Any] in
      [
        "running": false,
        "port": 0,
        "connectedClients": 0,
        "clientCount": 0,
        "bindAddress": "0.0.0.0",
        "error": iosUnsupportedHostMessage,
      ]
    }

    AsyncFunction("stopServer") { () -> [String: Any] in
      [
        "running": false,
        "port": 0,
        "connectedClients": 0,
        "clientCount": 0,
        "bindAddress": "0.0.0.0",
        "error": NSNull(),
      ]
    }

    AsyncFunction("getServerStatus") { () -> [String: Any] in
      [
        "running": false,
        "port": 0,
        "connectedClients": 0,
        "clientCount": 0,
        "bindAddress": "0.0.0.0",
        "error": NSNull(),
      ]
    }

    AsyncFunction("respondHttp") {
      (_: String, _: Int, _: [String: String]?, _: String?, _: Bool?) -> Bool in
      false
    }

    AsyncFunction("sendWsMessage") { (_: String, _: String, _: Bool?) -> Bool in
      false
    }

    AsyncFunction("closeWsClient") { (_: String, _: Int?, _: String?) -> Bool in
      false
    }

    AsyncFunction("getNetworkInfo") { () -> [String: Any] in
      let net = Self.collectNetworkSnapshot()
      let lanAddresses = net.addresses.filter { $0.kind == "lan" }.map { $0.address }
      let tailscaleAddresses = net.addresses.filter { $0.kind == "tailscale" }.map { $0.address }
      return [
        "lanIp": net.lanIp ?? NSNull(),
        "tailscaleIp": net.tailscaleIp ?? NSNull(),
        "lanAddresses": lanAddresses,
        "tailscaleAddresses": tailscaleAddresses,
        "port": 0,
        "addresses": net.addresses.map { entry in
          [
            "address": entry.address,
            "interfaceName": entry.interfaceName,
            "kind": entry.kind,
          ]
        },
      ]
    }

    AsyncFunction("isAccessibilityEnabled") { () -> Bool in
      false
    }

    AsyncFunction("openAccessibilitySettings") { () -> Bool in
      false
    }

    AsyncFunction("getScreenTree") { (_: Int?, _: Int?) -> [String: Any] in
      [
        "ok": false,
        "packageName": NSNull(),
        "screenWidth": 0,
        "screenHeight": 0,
        "nodeCount": 0,
        "nodes": [[String: Any]](),
        "truncated": false,
        "error": iosUnsupportedAutomationMessage,
      ]
    }

    AsyncFunction("takeScreenshot") { (_: Int?, _: Int?) -> [String: Any] in
      [
        "ok": false,
        "error": iosUnsupportedAutomationMessage,
      ]
    }

    AsyncFunction("performTap") { (_: Double, _: Double) -> [String: Any] in
      [
        "ok": false,
        "error": iosUnsupportedAutomationMessage,
      ]
    }

    AsyncFunction("performLongPress") { (_: Double, _: Double, _: Int?) -> [String: Any] in
      [
        "ok": false,
        "error": iosUnsupportedAutomationMessage,
      ]
    }

    AsyncFunction("performSwipe") {
      (_: Double, _: Double, _: Double, _: Double, _: Int?) -> [String: Any] in
      [
        "ok": false,
        "error": iosUnsupportedAutomationMessage,
      ]
    }

    AsyncFunction("clickNode") { (_: String?, _: String?, _: String?) -> [String: Any] in
      [
        "ok": false,
        "error": iosUnsupportedAutomationMessage,
      ]
    }

    AsyncFunction("setText") { (_: String, _: String?, _: Bool?) -> [String: Any] in
      [
        "ok": false,
        "error": iosUnsupportedAutomationMessage,
      ]
    }

    AsyncFunction("performGlobalAction") { (_: String) -> [String: Any] in
      [
        "ok": false,
        "error": iosUnsupportedAutomationMessage,
      ]
    }

    AsyncFunction("listApps") { (_: Bool?, _: String?) -> [[String: Any]] in
      []
    }

    AsyncFunction("launchApp") { (_: String) -> [String: Any] in
      [
        "ok": false,
        "error": iosUnsupportedAutomationMessage,
      ]
    }

    AsyncFunction("openUrl") { (rawUrl: String) async -> [String: Any] in
      let trimmed = rawUrl.trimmingCharacters(in: .whitespacesAndNewlines)
      guard let url = URL(string: trimmed), let rawScheme = url.scheme, !rawScheme.isEmpty else {
        return [
          "ok": false,
          "error": "Invalid URL: \(rawUrl)",
        ]
      }
      let scheme = rawScheme.lowercased()
      if iosBlockedUrlSchemes.contains(scheme) || !iosAllowedUrlSchemes.contains(scheme) {
        return [
          "ok": false,
          "error": "Blocked unsafe URL scheme: \(scheme)",
        ]
      }
      guard let host = url.host, !host.isEmpty else {
        return [
          "ok": false,
          "error": "Invalid URL: \(rawUrl)",
        ]
      }
      let opened = await Self.openUrlOnMain(url)
      if opened {
        return [
          "ok": true,
          "message": "Opened URL.",
          "detail": "Opened URL.",
        ]
      }
      return [
        "ok": false,
        "error": "iOS could not open URL.",
      ]
    }

    AsyncFunction("getDeviceState") { () async -> [String: Any] in
      let device = await Self.readIosDeviceSnapshot()
      let net = Self.collectNetworkSnapshot()
      return [
        "ok": true,
        "platform": "ios",
        "model": device.model,
        "manufacturer": "Apple",
        "osVersion": device.osVersion,
        "apiLevel": NSNull(),
        "batteryLevel": device.batteryLevel ?? NSNull(),
        "isCharging": device.isCharging,
        "screenOn": true,
        "isLocked": false,
        "screenWidth": device.screenWidth,
        "screenHeight": device.screenHeight,
        "density": device.density,
        "accessibilityEnabled": false,
        "foregroundPackage": NSNull(),
        "lanIp": net.lanIp ?? NSNull(),
        "tailscaleIp": net.tailscaleIp ?? NSNull(),
      ]
    }
  }

  @MainActor
  private static func openUrlOnMain(_ url: URL) async -> Bool {
    await UIApplication.shared.open(url)
  }

  @MainActor
  private static func readIosDeviceSnapshot() -> IosDeviceSnapshot {
    let device = UIDevice.current
    let wasBatteryMonitoringEnabled = device.isBatteryMonitoringEnabled
    if !wasBatteryMonitoringEnabled {
      device.isBatteryMonitoringEnabled = true
    }
    defer {
      if !wasBatteryMonitoringEnabled {
        device.isBatteryMonitoringEnabled = false
      }
    }
    let rawBattery = device.batteryLevel
    let batteryLevel: Int? = rawBattery >= 0
      ? min(100, max(0, Int((Double(rawBattery) * 100.0).rounded())))
      : nil
    let isCharging = device.batteryState == .charging || device.batteryState == .full

    let windowScenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let activeScene = windowScenes.first { $0.activationState == .foregroundActive }
      ?? windowScenes.first { $0.activationState == .foregroundInactive }
      ?? windowScenes.first

    let width: Int
    let height: Int
    let scale: Double
    if let screen = activeScene?.screen {
      scale = Double(screen.scale)
      width = Int((Double(screen.bounds.width) * scale).rounded())
      height = Int((Double(screen.bounds.height) * scale).rounded())
    } else {
      scale = 1.0
      width = 0
      height = 0
    }

    return IosDeviceSnapshot(
      model: readHardwareModel() ?? device.model,
      osVersion: device.systemVersion,
      batteryLevel: batteryLevel,
      isCharging: isCharging,
      screenWidth: width,
      screenHeight: height,
      density: scale
    )
  }

  private static func readHardwareModel() -> String? {
    var systemInfo = utsname()
    guard uname(&systemInfo) == 0 else { return nil }
    let identifier = withUnsafePointer(to: &systemInfo.machine) { ptr in
      ptr.withMemoryRebound(to: CChar.self, capacity: Int(_SYS_NAMELEN)) { cString in
        String(cString: cString)
      }
    }
    return identifier.isEmpty ? nil : identifier
  }

  private static func collectNetworkSnapshot() -> NetworkSnapshot {
    var ifaddrPointer: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&ifaddrPointer) == 0, let first = ifaddrPointer else {
      return NetworkSnapshot(lanIp: nil, tailscaleIp: nil, addresses: [])
    }
    defer { freeifaddrs(first) }

    var discovered: [DiscoveredAddress] = []
    var lanIp: String?
    var lanPriority = Int.max
    var tailscaleIp: String?
    var tailscalePriority = Int.max

    var cursor: UnsafeMutablePointer<ifaddrs>? = first
    while let current = cursor {
      let entry = current.pointee
      cursor = entry.ifa_next

      let flags = entry.ifa_flags
      let isUp = (flags & UInt32(IFF_UP)) != 0
      let isLoopback = (flags & UInt32(IFF_LOOPBACK)) != 0
      guard isUp, !isLoopback, let addrPtr = entry.ifa_addr else { continue }
      guard addrPtr.pointee.sa_family == UInt8(AF_INET) else { continue }
      guard Int(addrPtr.pointee.sa_len) >= MemoryLayout<sockaddr_in>.size else { continue }

      let ifaceName = entry.ifa_name.map { String(cString: $0) } ?? ""
      var ipv4 = UnsafeRawPointer(addrPtr).loadUnaligned(as: sockaddr_in.self).sin_addr
      var buffer = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
      guard inet_ntop(AF_INET, &ipv4, &buffer, socklen_t(INET_ADDRSTRLEN)) != nil else {
        continue
      }
      let nulIndex = buffer.firstIndex(of: 0) ?? buffer.endIndex
      let ip = String(decoding: buffer[..<nulIndex].map { UInt8(bitPattern: $0) }, as: UTF8.self)
      guard let kind = classifyIpv4Address(ip: ip, interfaceName: ifaceName) else { continue }

      discovered.append(DiscoveredAddress(address: ip, interfaceName: ifaceName, kind: kind))

      let lower = ifaceName.lowercased()
      if kind == "lan" {
        let priority = lower.hasPrefix("en") ? 0 : 1
        if priority < lanPriority {
          lanPriority = priority
          lanIp = ip
        }
      } else if kind == "tailscale" {
        let priority = lower.contains("tailscale") ? 0 : (lower.hasPrefix("utun") || lower.hasPrefix("tun") ? 1 : 2)
        if priority < tailscalePriority {
          tailscalePriority = priority
          tailscaleIp = ip
        }
      }
    }

    return NetworkSnapshot(lanIp: lanIp, tailscaleIp: tailscaleIp, addresses: discovered)
  }

  private static func classifyIpv4Address(ip: String, interfaceName: String) -> String? {
    let parts = ip.split(separator: ".").compactMap { Int($0) }
    guard parts.count == 4 else { return nil }
    let a = parts[0]
    let b = parts[1]
    let c = parts[2]
    let d = parts[3]
    guard (0...255).contains(a), (0...255).contains(b), (0...255).contains(c), (0...255).contains(d) else {
      return nil
    }
    if a == 127 || a == 0 || (a == 169 && b == 254) || a >= 224 {
      return nil
    }
    let iface = interfaceName.lowercased()
    let isTunnel = iface.hasPrefix("utun") || iface.hasPrefix("tun") || iface.contains("tailscale")
    if (a == 100 && (64...127).contains(b)) || (isTunnel && a == 100) {
      return "tailscale"
    }
    if (a == 192 && b == 168) || a == 10 || (a == 172 && (16...31).contains(b)) {
      return "lan"
    }
    return nil
  }
}
