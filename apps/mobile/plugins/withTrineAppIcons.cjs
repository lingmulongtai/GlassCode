"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { withAndroidManifest, withDangerousMod, withXcodeProject } = require("expo/config-plugins");

const DARK_ADAPTIVE_XML = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
  <background android:drawable="@mipmap/ic_launcher_dark_background"/>
  <foreground android:drawable="@mipmap/ic_launcher_dark_foreground"/>
  <monochrome android:drawable="@mipmap/ic_launcher_dark_monochrome"/>
</adaptive-icon>
`;

const LIGHT_ALIAS_NAME = ".MainActivityLight";
const DARK_ALIAS_NAME = ".MainActivityDark";

function isMainLauncherFilter(filter) {
  const hasMain = (filter.action ?? []).some(
    (entry) => entry.$?.["android:name"] === "android.intent.action.MAIN",
  );
  const hasLauncher = (filter.category ?? []).some(
    (entry) => entry.$?.["android:name"] === "android.intent.category.LAUNCHER",
  );
  return hasMain && hasLauncher;
}

function buildLauncherAlias({ name, enabled, icon, roundIcon }) {
  return {
    $: {
      "android:name": name,
      "android:targetActivity": ".MainActivity",
      "android:enabled": enabled ? "true" : "false",
      "android:exported": "true",
      "android:icon": icon,
      "android:roundIcon": roundIcon,
    },
    "intent-filter": [
      {
        action: [{ $: { "android:name": "android.intent.action.MAIN" } }],
        category: [{ $: { "android:name": "android.intent.category.LAUNCHER" } }],
      },
    ],
  };
}

function withAndroidDarkIconAssets(config) {
  return withDangerousMod(config, [
    "android",
    async (modConfig) => {
      const projectRoot = modConfig.modRequest.projectRoot;
      const resRoot = path.join(
        modConfig.modRequest.platformProjectRoot,
        "app",
        "src",
        "main",
        "res",
      );
      const anydpiDir = path.join(resRoot, "mipmap-anydpi-v26");
      const xxxhdpiDir = path.join(resRoot, "mipmap-xxxhdpi");
      fs.mkdirSync(anydpiDir, { recursive: true });
      fs.mkdirSync(xxxhdpiDir, { recursive: true });

      fs.writeFileSync(path.join(anydpiDir, "ic_launcher_dark.xml"), DARK_ADAPTIVE_XML);
      fs.writeFileSync(path.join(anydpiDir, "ic_launcher_dark_round.xml"), DARK_ADAPTIVE_XML);

      const assetsDir = path.join(projectRoot, "assets");
      const copies = [
        ["android-icon-foreground-dark.png", "ic_launcher_dark_foreground.png"],
        ["android-icon-background-dark.png", "ic_launcher_dark_background.png"],
        ["android-icon-mark.png", "ic_launcher_dark_monochrome.png"],
        ["trine-icon-dark.png", "ic_launcher_dark.png"],
        ["trine-icon-dark.png", "ic_launcher_dark_round.png"],
      ];
      for (const [srcName, dstName] of copies) {
        const src = path.join(assetsDir, srcName);
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, path.join(xxxhdpiDir, dstName));
        }
      }
      return modConfig;
    },
  ]);
}

function withAndroidIconAliases(config) {
  return withAndroidManifest(config, (nextConfig) => {
    const application = nextConfig.modResults.manifest.application?.[0];
    if (!application) return nextConfig;

    const mainActivity = (application.activity ?? []).find(
      (entry) =>
        entry.$?.["android:name"] === ".MainActivity" ||
        entry.$?.["android:name"]?.endsWith(".MainActivity"),
    );
    if (!mainActivity) return nextConfig;

    // Move MAIN+LAUNCHER into selectable aliases while keeping .MainActivity exported for deep links and dev-client.
    mainActivity["intent-filter"] = (mainActivity["intent-filter"] ?? []).filter(
      (filter) => !isMainLauncherFilter(filter),
    );
    mainActivity.$["android:exported"] = "true";

    const ownedAliases = new Set([LIGHT_ALIAS_NAME, DARK_ALIAS_NAME]);
    application["activity-alias"] = (application["activity-alias"] ?? []).filter(
      (entry) => !ownedAliases.has(entry.$?.["android:name"]),
    );

    application["activity-alias"].push(
      buildLauncherAlias({
        name: LIGHT_ALIAS_NAME,
        enabled: true,
        icon: "@mipmap/ic_launcher",
        roundIcon: "@mipmap/ic_launcher_round",
      }),
      buildLauncherAlias({
        name: DARK_ALIAS_NAME,
        enabled: false,
        icon: "@mipmap/ic_launcher_dark",
        roundIcon: "@mipmap/ic_launcher_dark_round",
      }),
    );

    return nextConfig;
  });
}

function withIosDarkAndAlternateIcons(config) {
  return withDangerousMod(config, [
    "ios",
    async (modConfig) => {
      const projectRoot = modConfig.modRequest.projectRoot;
      const iosRoot = modConfig.modRequest.platformProjectRoot;
      const projectName = modConfig.modRequest.projectName;
      if (!projectName) return modConfig;

      const xcassetsDir = path.join(iosRoot, projectName, "Images.xcassets");
      const appIconDir = path.join(xcassetsDir, "AppIcon.appiconset");
      const darkIconDir = path.join(xcassetsDir, "AppIconDark.appiconset");
      const assetsDir = path.join(projectRoot, "assets");

      const darkSrc = path.join(assetsDir, "trine-icon-dark.png");
      const tintedSrc = path.join(assetsDir, "trine-icon-tinted.png");

      if (fs.existsSync(appIconDir) && fs.existsSync(darkSrc)) {
        fs.copyFileSync(darkSrc, path.join(appIconDir, "App-Icon-Dark-1024x1024@1x.png"));
        if (fs.existsSync(tintedSrc)) {
          fs.copyFileSync(tintedSrc, path.join(appIconDir, "App-Icon-Tinted-1024x1024@1x.png"));
        }

        const primaryContents = {
          images: [
            {
              filename: "App-Icon-1024x1024@1x.png",
              idiom: "universal",
              platform: "ios",
              size: "1024x1024",
            },
            {
              appearances: [{ appearance: "luminosity", value: "dark" }],
              filename: "App-Icon-Dark-1024x1024@1x.png",
              idiom: "universal",
              platform: "ios",
              size: "1024x1024",
            },
            ...(fs.existsSync(tintedSrc)
              ? [
                  {
                    appearances: [{ appearance: "luminosity", value: "tinted" }],
                    filename: "App-Icon-Tinted-1024x1024@1x.png",
                    idiom: "universal",
                    platform: "ios",
                    size: "1024x1024",
                  },
                ]
              : []),
          ],
          info: { version: 1, author: "expo" },
        };
        fs.writeFileSync(
          path.join(appIconDir, "Contents.json"),
          JSON.stringify(primaryContents, null, 2) + "\n",
        );
      }

      if (fs.existsSync(xcassetsDir) && fs.existsSync(darkSrc)) {
        fs.mkdirSync(darkIconDir, { recursive: true });
        fs.copyFileSync(darkSrc, path.join(darkIconDir, "App-Icon-Dark-1024x1024@1x.png"));
        const darkContents = {
          images: [
            {
              filename: "App-Icon-Dark-1024x1024@1x.png",
              idiom: "universal",
              platform: "ios",
              size: "1024x1024",
            },
          ],
          info: { version: 1, author: "expo" },
        };
        fs.writeFileSync(
          path.join(darkIconDir, "Contents.json"),
          JSON.stringify(darkContents, null, 2) + "\n",
        );
      }

      return modConfig;
    },
  ]);
}

function withIosIncludeAllAppIconsBuildSetting(config) {
  return withXcodeProject(config, (cfg) => {
    const project = cfg.modResults;
    const configurations = project.pbxXCBuildConfigurationSection();
    for (const key of Object.keys(configurations)) {
      const entry = configurations[key];
      if (!entry || typeof entry !== "object" || !entry.buildSettings) continue;
      if (entry.buildSettings.ASSETCATALOG_COMPILER_APPICON_NAME) {
        entry.buildSettings.ASSETCATALOG_COMPILER_INCLUDE_ALL_APPICON_ASSETS = "YES";
      }
    }
    return cfg;
  });
}

module.exports = function withTrineAppIcons(config) {
  let next = withAndroidDarkIconAssets(config);
  next = withAndroidIconAliases(next);
  next = withIosDarkAndAlternateIcons(next);
  next = withIosIncludeAllAppIconsBuildSetting(next);
  return next;
};
