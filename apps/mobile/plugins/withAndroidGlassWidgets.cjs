const fs = require("node:fs");
const path = require("node:path");
const { withAndroidManifest, withDangerousMod } = require("expo/config-plugins");

const RECEIVERS = [
  {
    className: "SubscriptionUsageProvider",
    superClass: "GlassCodeUsageWidgetReceiver",
    labelRes: "@string/glasscode_usage_widget_label",
    xmlName: "glasscode_usage_widget_info",
    kind: "usage",
    xmlContent: `<?xml version="1.0" encoding="utf-8"?>
<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
  android:minWidth="110dp"
  android:minHeight="110dp"
  android:minResizeWidth="40dp"
  android:minResizeHeight="40dp"
  android:targetCellWidth="4"
  android:targetCellHeight="2"
  android:updatePeriodMillis="1800000"
  android:initialLayout="@layout/glasscode_widget_initial_loading"
  android:previewLayout="@layout/glasscode_widget_preview_usage"
  android:previewImage="@drawable/glasscode_widget_preview_usage_img"
  android:description="@string/glasscode_usage_widget_description"
  android:configure="expo.modules.t3androidwidgets.WidgetConfigureActivity"
  android:widgetFeatures="reconfigurable|configuration_optional"
  android:resizeMode="horizontal|vertical"
  android:widgetCategory="home_screen" />
`,
  },
  {
    className: "AgentActivityProvider",
    superClass: "GlassCodeAgentsWidgetReceiver",
    labelRes: "@string/glasscode_agents_widget_label",
    xmlName: "glasscode_agents_widget_info",
    kind: "agents",
    xmlContent: `<?xml version="1.0" encoding="utf-8"?>
<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
  android:minWidth="110dp"
  android:minHeight="40dp"
  android:minResizeWidth="40dp"
  android:minResizeHeight="40dp"
  android:targetCellWidth="4"
  android:targetCellHeight="2"
  android:updatePeriodMillis="1800000"
  android:initialLayout="@layout/glasscode_widget_initial_loading"
  android:previewLayout="@layout/glasscode_widget_preview_agents"
  android:previewImage="@drawable/glasscode_widget_preview_agents_img"
  android:description="@string/glasscode_agents_widget_description"
  android:configure="expo.modules.t3androidwidgets.WidgetConfigureActivity"
  android:widgetFeatures="reconfigurable|configuration_optional"
  android:resizeMode="horizontal|vertical"
  android:widgetCategory="home_screen" />
`,
  },
];

function withGlassWidgetManifest(config) {
  return withAndroidManifest(config, (nextConfig) => {
    const application = nextConfig.modResults.manifest.application?.[0];
    if (!application) {
      throw new Error("AndroidManifest.xml is missing <application> for Android widgets.");
    }

    application.receiver ??= [];
    const targetNames = new Set(RECEIVERS.map((r) => `.${r.className}`));
    application.receiver = application.receiver.filter(
      (entry) => !targetNames.has(entry.$?.["android:name"]),
    );

    for (const receiver of RECEIVERS) {
      application.receiver.push({
        $: {
          "android:name": `.${receiver.className}`,
          "android:exported": "true",
          "android:label": receiver.labelRes,
        },
        "intent-filter": [
          {
            action: [{ $: { "android:name": "android.appwidget.action.APPWIDGET_UPDATE" } }],
          },
        ],
        "meta-data": [
          {
            $: {
              "android:name": "android.appwidget.provider",
              "android:resource": `@xml/${receiver.xmlName}`,
            },
          },
          {
            $: {
              "android:name": "com.glasscode.widgets.KIND",
              "android:value": receiver.kind,
            },
          },
        ],
      });
    }

    return nextConfig;
  });
}

function withGlassWidgetFiles(config) {
  return withDangerousMod(config, [
    "android",
    async (modConfig) => {
      const androidPackage = modConfig.android?.package;
      if (!androidPackage) {
        throw new Error("android.package is required to generate Android widget receivers.");
      }

      const mainDir = path.join(modConfig.modRequest.platformProjectRoot, "app", "src", "main");
      const xmlDir = path.join(mainDir, "res", "xml");
      const javaDir = path.join(mainDir, "java", ...androidPackage.split("."));
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.mkdirSync(javaDir, { recursive: true });

      for (const receiver of RECEIVERS) {
        fs.writeFileSync(path.join(xmlDir, `${receiver.xmlName}.xml`), receiver.xmlContent);
        const kotlinSource = `package ${androidPackage}

import expo.modules.t3androidwidgets.${receiver.superClass}

class ${receiver.className} : ${receiver.superClass}()
`;
        fs.writeFileSync(path.join(javaDir, `${receiver.className}.kt`), kotlinSource);
      }

      return modConfig;
    },
  ]);
}

module.exports = function withAndroidGlassWidgets(config) {
  return withGlassWidgetFiles(withGlassWidgetManifest(config));
};
