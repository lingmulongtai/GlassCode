const { withAndroidManifest } = require("expo/config-plugins");

const FOREGROUND_SERVICE_NAME = "expo.modules.t3tamable.T3TamaBleForegroundService";

function upsertPermission(manifest, attrs) {
  manifest["uses-permission"] ??= [];
  const name = attrs["android:name"];
  const existingIndex = manifest["uses-permission"].findIndex(
    (entry) => entry.$?.["android:name"] === name,
  );
  if (existingIndex >= 0) {
    manifest["uses-permission"][existingIndex] = {
      $: { ...manifest["uses-permission"][existingIndex].$, ...attrs },
    };
    return;
  }
  manifest["uses-permission"].push({ $: attrs });
}

function ensureBleFeature(manifest) {
  manifest["uses-feature"] ??= [];
  const exists = manifest["uses-feature"].some(
    (entry) => entry.$?.["android:name"] === "android.hardware.bluetooth_le",
  );
  if (!exists) {
    manifest["uses-feature"].push({
      $: {
        "android:name": "android.hardware.bluetooth_le",
        "android:required": "false",
      },
    });
  }
}

module.exports = function withAndroidTamaBle(config) {
  return withAndroidManifest(config, (nextConfig) => {
    const manifest = nextConfig.modResults.manifest;
    const application = manifest.application?.[0];
    if (!application) {
      throw new Error("AndroidManifest.xml is missing <application> for Tama3code BLE service.");
    }

    // Android 12+ (API 31+) BLE permissions without requiring location permission.
    upsertPermission(manifest, {
      "android:name": "android.permission.BLUETOOTH_SCAN",
      "android:usesPermissionFlags": "neverForLocation",
    });
    upsertPermission(manifest, {
      "android:name": "android.permission.BLUETOOTH_CONNECT",
    });
    // Legacy Android <= 11 permissions.
    upsertPermission(manifest, {
      "android:name": "android.permission.BLUETOOTH",
      "android:maxSdkVersion": "30",
    });
    upsertPermission(manifest, {
      "android:name": "android.permission.BLUETOOTH_ADMIN",
      "android:maxSdkVersion": "30",
    });
    upsertPermission(manifest, {
      "android:name": "android.permission.ACCESS_FINE_LOCATION",
      "android:maxSdkVersion": "30",
    });
    // Foreground service for keeping the BLE companion link alive in the background.
    upsertPermission(manifest, {
      "android:name": "android.permission.FOREGROUND_SERVICE",
    });
    upsertPermission(manifest, {
      "android:name": "android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE",
    });

    ensureBleFeature(manifest);

    application.service ??= [];
    application.service = application.service.filter(
      (entry) => entry.$?.["android:name"] !== FOREGROUND_SERVICE_NAME,
    );
    application.service.push({
      $: {
        "android:name": FOREGROUND_SERVICE_NAME,
        "android:exported": "false",
        "android:foregroundServiceType": "connectedDevice",
      },
    });

    return nextConfig;
  });
};
