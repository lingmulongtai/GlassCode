import Darwin
import Foundation
import UIKit

final class T3DeviceMonitor {
  private let lock = NSLock()
  private var prevCpuTicks: [(user: UInt64, system: UInt64, idle: UInt64, nice: UInt64)] = []
  private var prevNetBytes: (rx: UInt64, tx: UInt64, atMs: Double)?

  func readSample() -> [String: Any] {
    let startNs = DispatchTime.now().uptimeNanoseconds
    let nowMs = Date().timeIntervalSince1970 * 1000.0
    let processInfo = ProcessInfo.processInfo
    let coreCount = max(1, processInfo.processorCount)

    let cpu = readCpuLoad(coreCount: coreCount)
    let mem = readMemoryStats()
    let storage = readStorageStats()
    let net = readNetworkStats(nowMs: nowMs)
    let battery = readBatteryStatsOnMain()
    let thermal = thermalStatusLabel(processInfo.thermalState)
    let appBytes = readAppFootprintBytes()

    let deviceInfo = readDeviceIdentityOnMain()
    let sampleMs = max(1.0, Double(DispatchTime.now().uptimeNanoseconds - startNs) / 1_000_000.0)

    var staticDict: [String: Any] = [
      "host": deviceInfo.name,
      "os": deviceInfo.osLabel,
      "cpuName": deviceInfo.hardwareModel,
      "cores": coreCount,
      "threads": coreCount,
      "memTotal": Double(mem.total),
    ]
    if let baseMhz = cpu.baseMhz {
      staticDict["baseMhz"] = baseMhz
    }

    var cpuDict: [String: Any] = [
      "total": cpu.totalPct,
      "cores": cpu.corePcts,
      "mhz": 0.0,
    ]
    if let kernel = cpu.kernelPct {
      cpuDict["kernel"] = kernel
    }

    var memDict: [String: Any] = [
      "used": Double(mem.used),
      "total": Double(mem.total),
      "available": Double(mem.available),
      "free": Double(mem.free),
      "cached": Double(mem.cached),
      "compressed": Double(mem.compressed),
      "wired": Double(mem.wired),
    ]
    if let swap = mem.swapUsed {
      memDict["swapUsed"] = Double(swap)
    }

    let diskDict: [String: Any] = [
      "read": 0.0,
      "write": 0.0,
      "active": 0.0,
      "volumes": [
        [
          "name": "Internal",
          "label": "Storage",
          "size": Double(storage.total),
          "free": Double(storage.free),
        ],
      ],
    ]

    let netDict: [String: Any] = [
      "down": net.downBps,
      "up": net.upBps,
      "adapters": net.adapters,
    ]

    var sample: [String: Any] = [
      "v": 7,
      "t": nowMs,
      "static": staticDict,
      "uptime": processInfo.systemUptime,
      "processes": 1,
      "cpu": cpuDict,
      "mem": memDict,
      "disk": diskDict,
      "net": netDict,
      "gpu": NSNull(),
      "top": [],
      "sampleMs": sampleMs,
    ]
    if let battery {
      sample["battery"] = battery
    } else {
      sample["battery"] = NSNull()
    }

    var extra: [String: Any] = [
      "thermalStatus": thermal,
      "lowMemory": false,
      "lowPowerMode": processInfo.isLowPowerModeEnabled,
      "cpuLoadSource": cpu.source,
    ]
    if let appBytes {
      extra["appMemoryBytes"] = Double(appBytes)
    }

    return [
      "sample": sample,
      "extra": extra,
    ]
  }

  func readMemorySnapshotForTrim() -> (availableBytes: UInt64, appBytes: UInt64?) {
    let mem = readMemoryStats()
    return (mem.available, readAppFootprintBytes())
  }

  private struct CpuResult {
    let totalPct: Double
    let kernelPct: Double?
    let corePcts: [Double]
    let baseMhz: Double?
    let source: String
  }

  private func readCpuLoad(coreCount: Int) -> CpuResult {
    var numCpus: natural_t = 0
    var cpuInfo: processor_info_array_t?
    var numCpuInfo: mach_msg_type_number_t = 0
    let result = host_processor_info(
      mach_host_self(),
      PROCESSOR_CPU_LOAD_INFO,
      &numCpus,
      &cpuInfo,
      &numCpuInfo
    )
    guard result == KERN_SUCCESS, let cpuInfo else {
      return CpuResult(
        totalPct: 0.0,
        kernelPct: nil,
        corePcts: Array(repeating: 0.0, count: coreCount),
        baseMhz: nil,
        source: "process"
      )
    }
    defer {
      let byteCount = vm_size_t(numCpuInfo) * vm_size_t(MemoryLayout<integer_t>.stride)
      vm_deallocate(mach_task_self_, vm_address_t(bitPattern: cpuInfo), byteCount)
    }

    let count = Int(numCpus)
    var current: [(user: UInt64, system: UInt64, idle: UInt64, nice: UInt64)] = []
    current.reserveCapacity(count)
    for i in 0..<count {
      let base = i * Int(CPU_STATE_MAX)
      current.append((
        user: UInt64(max(0, cpuInfo[base + Int(CPU_STATE_USER)])),
        system: UInt64(max(0, cpuInfo[base + Int(CPU_STATE_SYSTEM)])),
        idle: UInt64(max(0, cpuInfo[base + Int(CPU_STATE_IDLE)])),
        nice: UInt64(max(0, cpuInfo[base + Int(CPU_STATE_NICE)])),
      ))
    }

    lock.lock()
    let prev = prevCpuTicks
    prevCpuTicks = current
    lock.unlock()

    guard prev.count == current.count, !current.isEmpty else {
      return CpuResult(
        totalPct: 0.0,
        kernelPct: 0.0,
        corePcts: Array(repeating: 0.0, count: max(1, count)),
        baseMhz: nil,
        source: "system"
      )
    }

    var sumTotal: Double = 0
    var sumActive: Double = 0
    var sumSystem: Double = 0
    var corePcts: [Double] = []
    corePcts.reserveCapacity(count)

    for i in 0..<count {
      let dUser = current[i].user >= prev[i].user ? current[i].user - prev[i].user : 0
      let dSys = current[i].system >= prev[i].system ? current[i].system - prev[i].system : 0
      let dIdle = current[i].idle >= prev[i].idle ? current[i].idle - prev[i].idle : 0
      let dNice = current[i].nice >= prev[i].nice ? current[i].nice - prev[i].nice : 0
      let total = Double(dUser + dSys + dIdle + dNice)
      let active = Double(dUser + dSys + dNice)
      sumTotal += total
      sumActive += active
      sumSystem += Double(dSys)
      let pct = total > 0 ? clampPct((active / total) * 100.0) : 0.0
      corePcts.append(pct)
    }

    let totalPct = sumTotal > 0 ? clampPct((sumActive / sumTotal) * 100.0) : 0.0
    let kernelPct = sumTotal > 0 ? clampPct((sumSystem / sumTotal) * 100.0) : 0.0
    return CpuResult(
      totalPct: totalPct,
      kernelPct: kernelPct,
      corePcts: corePcts,
      baseMhz: nil,
      source: "system"
    )
  }

  private struct MemoryStats {
    let total: UInt64
    let used: UInt64
    let available: UInt64
    let free: UInt64
    let cached: UInt64
    let compressed: UInt64
    let wired: UInt64
    let swapUsed: UInt64?
  }

  private func readMemoryStats() -> MemoryStats {
    let total = ProcessInfo.processInfo.physicalMemory
    var pageSize: vm_size_t = 0
    host_page_size(mach_host_self(), &pageSize)
    let page = UInt64(pageSize > 0 ? pageSize : 16384)

    var vmStats = vm_statistics64()
    var count = mach_msg_type_number_t(MemoryLayout<vm_statistics64_data_t>.stride / MemoryLayout<integer_t>.stride)
    let kr = withUnsafeMutablePointer(to: &vmStats) { ptr in
      ptr.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { intPtr in
        host_statistics64(mach_host_self(), HOST_VM_INFO64, intPtr, &count)
      }
    }
    guard kr == KERN_SUCCESS else {
      return MemoryStats(total: total, used: 0, available: total, free: total, cached: 0, compressed: 0, wired: 0, swapUsed: nil)
    }

    let active = UInt64(vmStats.active_count) * page
    let inactive = UInt64(vmStats.inactive_count) * page
    let wired = UInt64(vmStats.wire_count) * page
    let compressed = UInt64(vmStats.compressor_page_count) * page
    let free = UInt64(vmStats.free_count) * page
    let speculative = UInt64(vmStats.speculative_count) * page

    let used = min(total, active + wired + compressed)
    let available = total > used ? total - used : 0
    let cached = inactive + speculative

    var swapUsage = xsw_usage()
    var swapSize = MemoryLayout<xsw_usage>.stride
    let swapUsed: UInt64? =
      sysctlbyname("vm.swapusage", &swapUsage, &swapSize, nil, 0) == 0 ? swapUsage.xsu_used : nil

    return MemoryStats(
      total: total,
      used: used,
      available: available,
      free: free,
      cached: cached,
      compressed: compressed,
      wired: wired,
      swapUsed: swapUsed
    )
  }

  private func readAppFootprintBytes() -> UInt64? {
    var info = task_vm_info_data_t()
    var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.stride / MemoryLayout<natural_t>.stride)
    let kr = withUnsafeMutablePointer(to: &info) { ptr in
      ptr.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { intPtr in
        task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), intPtr, &count)
      }
    }
    guard kr == KERN_SUCCESS else { return nil }
    return info.phys_footprint
  }

  private func readStorageStats() -> (total: UInt64, free: UInt64) {
    let url = URL(fileURLWithPath: NSHomeDirectory())
    guard let values = try? url.resourceValues(forKeys: [
      .volumeTotalCapacityKey,
      .volumeAvailableCapacityForImportantUsageKey,
      .volumeAvailableCapacityKey,
    ]) else {
      return (0, 0)
    }
    let total = UInt64(max(0, values.volumeTotalCapacity ?? 0))
    let freeVal = values.volumeAvailableCapacityForImportantUsage ?? Int64(values.volumeAvailableCapacity ?? 0)
    let free = UInt64(max(0, freeVal))
    return (total, free)
  }

  private struct NetworkResult {
    let downBps: Double
    let upBps: Double
    let adapters: [[String: Any]]
  }

  private func readNetworkStats(nowMs: Double) -> NetworkResult {
    var ifaddrPtr: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&ifaddrPtr) == 0, let first = ifaddrPtr else {
      return NetworkResult(downBps: 0, upBps: 0, adapters: [])
    }
    defer { freeifaddrs(ifaddrPtr) }

    var totalRx: UInt64 = 0
    var totalTx: UInt64 = 0
    var wifiIpv4: String?
    var cellIpv4: String?
    var vpnIpv4: String?

    var cursor: UnsafeMutablePointer<ifaddrs>? = first
    while let current = cursor {
      let flags = Int32(current.pointee.ifa_flags)
      let isUp = (flags & IFF_UP) != 0 && (flags & IFF_LOOPBACK) == 0
      if isUp, let namePtr = current.pointee.ifa_name, let addr = current.pointee.ifa_addr {
        let name = String(cString: namePtr)
        let family = Int32(addr.pointee.sa_family)
        if family == AF_LINK, let dataPtr = current.pointee.ifa_data {
          if name.hasPrefix("en") || name.hasPrefix("pdp_ip") {
            let data = dataPtr.assumingMemoryBound(to: if_data.self).pointee
            totalRx &+= UInt64(data.ifi_ibytes)
            totalTx &+= UInt64(data.ifi_obytes)
          }
        } else if family == AF_INET {
          var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
          if getnameinfo(addr, socklen_t(addr.pointee.sa_len), &host, socklen_t(host.count), nil, 0, NI_NUMERICHOST) == 0 {
            let ip = String(cString: host)
            if name == "en0" { wifiIpv4 = ip }
            else if name.hasPrefix("pdp_ip") { cellIpv4 = ip }
            else if name.hasPrefix("utun") { vpnIpv4 = ip }
          }
        }
      }
      cursor = current.pointee.ifa_next
    }

    var downBps = 0.0
    var upBps = 0.0
    lock.lock()
    if let prev = prevNetBytes, nowMs > prev.atMs {
      let dtSec = (nowMs - prev.atMs) / 1000.0
      if dtSec > 0 {
        let drx = totalRx >= prev.rx ? totalRx - prev.rx : 0
        let dtx = totalTx >= prev.tx ? totalTx - prev.tx : 0
        downBps = Double(drx) / dtSec
        upBps = Double(dtx) / dtSec
      }
    }
    prevNetBytes = (totalRx, totalTx, nowMs)
    lock.unlock()

    let kind: String
    let name: String
    let ipv4: String?
    if let ip = wifiIpv4 {
      kind = "wifi"; name = "Wi-Fi"; ipv4 = ip
    } else if let ip = cellIpv4 {
      kind = "other"; name = "Cellular"; ipv4 = ip
    } else if let ip = vpnIpv4 {
      kind = "virtual"; name = "VPN"; ipv4 = ip
    } else {
      kind = "other"; name = "Network"; ipv4 = nil
    }

    var adapter: [String: Any] = [
      "id": kind,
      "name": name,
      "kind": kind,
      "linkMbps": NSNull(),
      "down": downBps,
      "up": upBps,
    ]
    if let ipv4 {
      adapter["ipv4"] = ipv4
    } else {
      adapter["ipv4"] = NSNull()
    }
    return NetworkResult(downBps: downBps, upBps: upBps, adapters: [adapter])
  }

  private func readBatteryStatsOnMain() -> [String: Any]? {
    let read: () -> [String: Any]? = {
      let device = UIDevice.current
      if !device.isBatteryMonitoringEnabled {
        device.isBatteryMonitoringEnabled = true
      }
      let level = device.batteryLevel
      guard level >= 0 else { return nil }
      let state = device.batteryState
      let charging = state == .charging || state == .full
      return [
        "percent": self.clampPct(Double(level) * 100.0),
        "charging": charging,
      ]
    }
    if Thread.isMainThread { return read() }
    return DispatchQueue.main.sync(execute: read)
  }

  private func readDeviceIdentityOnMain() -> (name: String, osLabel: String, hardwareModel: String) {
    var systemInfo = utsname()
    uname(&systemInfo)
    let machine = withUnsafePointer(to: &systemInfo.machine) { ptr in
      ptr.withMemoryRebound(to: CChar.self, capacity: Int(_SYS_NAMELEN)) { String(cString: $0) }
    }
    let read: () -> (String, String, String) = {
      let device = UIDevice.current
      let osName = device.systemName
      let osVer = device.systemVersion
      return (device.name, "\(osName) \(osVer)", machine)
    }
    if Thread.isMainThread { return read() }
    return DispatchQueue.main.sync(execute: read)
  }

  private func thermalStatusLabel(_ state: ProcessInfo.ThermalState) -> String {
    switch state {
    case .nominal: return "nominal"
    case .fair: return "fair"
    case .serious: return "serious"
    case .critical: return "critical"
    @unknown default: return "nominal"
    }
  }

  private func clampPct(_ value: Double) -> Double {
    guard value.isFinite else { return 0.0 }
    return min(100.0, max(0.0, (value * 10.0).rounded() / 10.0))
  }
}
