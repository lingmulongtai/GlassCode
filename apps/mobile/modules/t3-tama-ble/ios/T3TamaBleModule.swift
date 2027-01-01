import ExpoModulesCore
import Foundation

public final class T3TamaBleModule: Module {
  private func unsupportedStatus() -> [String: Any] {
    [
      "supported": false,
      "bluetoothEnabled": false,
      "permissionsGranted": false,
      "scanning": false,
      "state": "disconnected",
      "deviceId": NSNull(),
      "deviceName": NSNull(),
      "mtu": 23,
      "otaSupported": false,
      "foregroundServiceActive": false,
      "error": "Tama3code BLE support on iOS is planned for a follow-up release.",
    ]
  }

  public func definition() -> ModuleDefinition {
    Name("T3TamaBle")

    Events(
      "onStateChange",
      "onDeviceFound",
      "onMessage",
      "onAudioChunk"
    )

    AsyncFunction("getStatus") { () -> [String: Any] in
      self.unsupportedStatus()
    }

    AsyncFunction("startScan") { () -> [String: Any] in
      self.unsupportedStatus()
    }

    AsyncFunction("stopScan") { () -> [String: Any] in
      self.unsupportedStatus()
    }

    AsyncFunction("connect") {
      (_: String, _: String?, _: Bool?, _: Bool?) -> [String: Any] in
      self.unsupportedStatus()
    }

    AsyncFunction("disconnect") { (_: Bool?) -> [String: Any] in
      self.unsupportedStatus()
    }

    AsyncFunction("setBackgroundServiceEnabled") { (_: Bool) -> [String: Any] in
      self.unsupportedStatus()
    }

    AsyncFunction("sendLine") { (_: String) -> Bool in
      false
    }

    AsyncFunction("writeOtaChunk") { (_: String) -> Bool in
      false
    }
  }
}
