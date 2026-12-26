const fs = require("node:fs");
const path = require("node:path");
const { withAndroidManifest, withDangerousMod } = require("expo/config-plugins");

const REQUIRED_PERMISSIONS = [
  "android.permission.FOREGROUND_SERVICE",
  "android.permission.FOREGROUND_SERVICE_DATA_SYNC",
  "android.permission.POST_NOTIFICATIONS",
];

const FOREGROUND_SERVICE_NAME = "expo.modules.t3mobilehost.T3MobileHostForegroundService";
const ACCESSIBILITY_SERVICE_NAME = "expo.modules.t3mobilehost.T3PhoneAccessibilityService";

const ACCESSIBILITY_CONFIG_XML = `<?xml version="1.0" encoding="utf-8"?>
<accessibility-service xmlns:android="http://schemas.android.com/apk/res/android"
  android:accessibilityEventTypes="typeWindowStateChanged|typeWindowContentChanged"
  android:accessibilityFeedbackType="feedbackGeneric"
  android:accessibilityFlags="flagReportViewIds|flagRetrieveInteractiveWindows|flagIncludeNotImportantViews"
  android:canRetrieveWindowContent="true"
  android:canPerformGestures="true"
  android:canTakeScreenshot="true"
  android:notificationTimeout="100" />
`;

function ensurePermission(manifest, permissionName) {
  manifest["uses-permission"] ??= [];
  const exists = manifest["uses-permission"].some(
    (entry) => entry.$?.["android:name"] === permissionName,
  );
  if (!exists) {
    manifest["uses-permission"].push({
      $: { "android:name": permissionName },
    });
  }
}

function ensureLauncherQuery(manifest) {
  manifest.queries ??= [];
  let queries = manifest.queries[0];
  if (!queries) {
    queries = {};
    manifest.queries.push(queries);
  }
  queries.intent ??= [];

  const hasMainLauncher = queries.intent.some((intentEntry) => {
    const hasMain = (intentEntry.action ?? []).some(
      (action) => action.$?.["android:name"] === "android.intent.action.MAIN",
    );
    const hasLauncher = (intentEntry.category ?? []).some(
      (category) => category.$?.["android:name"] === "android.intent.category.LAUNCHER",
    );
    return hasMain && hasLauncher;
  });

  if (!hasMainLauncher) {
    queries.intent.push({
      action: [{ $: { "android:name": "android.intent.action.MAIN" } }],
      category: [{ $: { "android:name": "android.intent.category.LAUNCHER" } }],
    });
  }
}

function withMobileHostManifest(config) {
  return withAndroidManifest(config, (nextConfig) => {
    const manifest = nextConfig.modResults.manifest;
    const application = manifest.application?.[0];
    if (!application) {
      throw new Error("AndroidManifest.xml is missing <application> for mobile host services.");
    }

    for (const permission of REQUIRED_PERMISSIONS) {
      ensurePermission(manifest, permission);
    }

    ensureLauncherQuery(manifest);

    application.service ??= [];
    const ownedServices = new Set([FOREGROUND_SERVICE_NAME, ACCESSIBILITY_SERVICE_NAME]);
    application.service = application.service.filter(
      (entry) => !ownedServices.has(entry.$?.["android:name"]),
    );

    application.service.push({
      $: {
        "android:name": FOREGROUND_SERVICE_NAME,
        "android:exported": "false",
        "android:foregroundServiceType": "dataSync",
      },
    });

    application.service.push({
      $: {
        "android:name": ACCESSIBILITY_SERVICE_NAME,
        "android:exported": "false",
        "android:permission": "android.permission.BIND_ACCESSIBILITY_SERVICE",
        "android:label": "GlassCode Phone Control",
      },
      "intent-filter": [
        {
          action: [{ $: { "android:name": "android.accessibilityservice.AccessibilityService" } }],
        },
      ],
      "meta-data": [
        {
          $: {
            "android:name": "android.accessibilityservice",
            "android:resource": "@xml/t3_accessibility_service_config",
          },
        },
      ],
    });

    return nextConfig;
  });
}

function withAccessibilityServiceXml(config) {
  return withDangerousMod(config, [
    "android",
    async (modConfig) => {
      const xmlDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        "app",
        "src",
        "main",
        "res",
        "xml",
      );
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(
        path.join(xmlDir, "t3_accessibility_service_config.xml"),
        ACCESSIBILITY_CONFIG_XML,
      );
      return modConfig;
    },
  ]);
}

module.exports = function withAndroidMobileHost(config) {
  return withAccessibilityServiceXml(withMobileHostManifest(config));
};
