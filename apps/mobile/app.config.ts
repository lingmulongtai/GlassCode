import type { ExpoConfig } from "expo/config";

import { loadRepoEnv } from "../../scripts/lib/public-config.ts";

type AppVariant = "development" | "preview" | "production";

const repoEnv = loadRepoEnv();
Object.assign(process.env, repoEnv);
// Expo's TypeScript setup otherwise installs `typescript` on every start; we typecheck with tsrs.
process.env.EXPO_NO_TYPESCRIPT_SETUP = "1";

const APP_VARIANT = resolveAppVariant(repoEnv.APP_VARIANT);
const isIosPersonalTeamBuild = repoEnv.T3CODE_IOS_PERSONAL_TEAM === "1";
const runtimeVersionPolicy =
  process.env.MOBILE_VERSION_POLICY ??
  (APP_VARIANT === "development" ? "appVersion" : "fingerprint");

const personalTeamBundleIdentifier = repoEnv.T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID?.trim();
const IOS_BUNDLE_IDENTIFIER_PATTERN = /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;

// Compiled into the native project. Without a relay, Observe's native side could dispatch to
// Expo's own ingest before observe.ts turns it off; `.invalid` never resolves (RFC 6761).
// expo-observe's Android ObserveModule.OnCreate also requires a non-null extra.eas.projectId
// even when dispatching is disabled, so default to a local-only nil UUID when no EAS project is set.
const observeEndpointUrl = repoEnv.T3CODE_RELAY_URL?.trim()
  ? new URL("/v1/mobile/observe", repoEnv.T3CODE_RELAY_URL.trim()).toString()
  : "https://observe.invalid";
const observeProjectId =
  repoEnv.GLASSCODE_EAS_PROJECT_ID?.trim() || "00000000-0000-0000-0000-000000000000";

const androidAdaptiveForeground = "./assets/android-icon-foreground.png";

if (
  isIosPersonalTeamBuild &&
  (!personalTeamBundleIdentifier ||
    !IOS_BUNDLE_IDENTIFIER_PATTERN.test(personalTeamBundleIdentifier))
) {
  throw new Error(
    "T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID must be a reverse-DNS identifier such as com.example.glasscode when T3CODE_IOS_PERSONAL_TEAM=1.",
  );
}

const DEVELOPMENT_ASSETS = {
  appIcon: "./assets/glasscode-icon-dev.png",
  splashIcon: "./assets/splash/splash-transparent.png",
  androidAdaptiveForeground,
  androidAdaptiveBackgroundColor: "#EFECE6",
  androidAdaptiveBackgroundImage: "./assets/android-icon-background-dev.png",
  androidSplashDrawable: "./assets/splash/android-splash-transparent.xml",
  androidMonochromeIcon: "./assets/android-icon-mark.png",
  androidNotificationIcon: "./assets/android-notification-icon.png",
  androidNotificationColor: "#141418",
} as const;

const PREVIEW_ASSETS = {
  appIcon: "./assets/glasscode-icon-nightly.png",
  splashIcon: "./assets/splash/splash-transparent.png",
  androidAdaptiveForeground,
  androidAdaptiveBackgroundColor: "#E8ECF2",
  androidAdaptiveBackgroundImage: "./assets/android-icon-background-nightly.png",
  androidSplashDrawable: "./assets/splash/android-splash-transparent.xml",
  androidMonochromeIcon: "./assets/android-icon-mark.png",
  androidNotificationIcon: "./assets/android-notification-icon.png",
  androidNotificationColor: "#141418",
} as const;

const RELEASE_ASSETS = {
  appIcon: "./assets/glasscode-icon-prod.png",
  splashIcon: "./assets/splash/splash-transparent.png",
  androidAdaptiveForeground,
  androidAdaptiveBackgroundColor: "#FAFBFA",
  androidAdaptiveBackgroundImage: "./assets/android-icon-background-prod.png",
  androidSplashDrawable: "./assets/splash/android-splash-transparent.xml",
  androidMonochromeIcon: "./assets/android-icon-mark.png",
  androidNotificationIcon: "./assets/android-notification-icon.png",
  androidNotificationColor: "#141418",
} as const;

const VARIANT_CONFIG = {
  development: {
    appName: "trine Dev",
    scheme: "glasscode-dev",
    iosBundleIdentifier: "com.lingmulongtai.glasscode.dev",
    androidPackage: "com.lingmulongtai.glasscode.dev",
    relyingParty: "clerk.t3.codes",
    assets: DEVELOPMENT_ASSETS,
  },
  preview: {
    appName: "trine Preview",
    scheme: "glasscode-preview",
    iosBundleIdentifier: "com.lingmulongtai.glasscode.preview",
    androidPackage: "com.lingmulongtai.glasscode.preview",
    relyingParty: "clerk.t3.codes",
    assets: PREVIEW_ASSETS,
  },
  production: {
    appName: "trine",
    scheme: "glasscode",
    iosBundleIdentifier: "com.lingmulongtai.glasscode",
    androidPackage: "com.lingmulongtai.glasscode",
    relyingParty: "clerk.t3.codes",
    assets: RELEASE_ASSETS,
  },
} as const;

function resolveAppVariant(value: string | undefined): AppVariant {
  switch (value) {
    case "development":
    case "preview":
    case "production":
      return value;
    case undefined:
      return "production";
    default:
      throw new Error("APP_VARIANT must be development, preview, or production.");
  }
}

function parsePositiveInteger(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number.parseInt(value.trim(), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

const variant = VARIANT_CONFIG[APP_VARIANT];
const iosBundleIdentifier = isIosPersonalTeamBuild
  ? personalTeamBundleIdentifier!
  : variant.iosBundleIdentifier;
const androidVersionCode = parsePositiveInteger(repoEnv.GLASSCODE_ANDROID_VERSION_CODE);
const iosBuildNumber = repoEnv.GLASSCODE_IOS_BUILD_NUMBER?.trim() || undefined;
const otaUpdatesEnabled =
  repoEnv.GLASSCODE_UPDATES_ENABLED === "1" && Boolean(repoEnv.GLASSCODE_UPDATES_URL?.trim());

const interVariableFont = "./assets/fonts/Inter-Variable.ttf";

const ibmPlexMonoFonts = {
  regular: "./assets/fonts/IBMPlexMono-Regular.ttf",
  medium: "./assets/fonts/IBMPlexMono-Medium.ttf",
  semibold: "./assets/fonts/IBMPlexMono-SemiBold.ttf",
} as const;

const dmSansFonts = {
  regular: "@expo-google-fonts/dm-sans/400Regular/DMSans_400Regular.ttf",
  medium: "@expo-google-fonts/dm-sans/500Medium/DMSans_500Medium.ttf",
  bold: "@expo-google-fonts/dm-sans/700Bold/DMSans_700Bold.ttf",
} as const;

const mesloFonts = {
  regular: "./assets/fonts/MesloLGS-NF-Regular.ttf",
  bold: "./assets/fonts/MesloLGS-NF-Bold.ttf",
} as const;

const plusJakartaSansVariableFont = "./assets/fonts/PlusJakartaSans-Variable.ttf";
const ibmPlexSansVariableFont = "./assets/fonts/IBMPlexSans-Variable.ttf";
const spaceGroteskFonts = {
  regular: "./assets/fonts/SpaceGrotesk-Regular.ttf",
  medium: "./assets/fonts/SpaceGrotesk-Medium.ttf",
  bold: "./assets/fonts/SpaceGrotesk-Bold.ttf",
} as const;
const outfitVariableFont = "./assets/fonts/Outfit-Variable.ttf";
const nunitoVariableFont = "./assets/fonts/Nunito-Variable.ttf";
const loraVariableFont = "./assets/fonts/Lora-Variable.ttf";
const newsreaderVariableFont = "./assets/fonts/Newsreader-Variable.ttf";

const bizUdpGothicFonts = {
  regular: "./assets/fonts/BIZUDPGothic-Regular.ttf",
  bold: "./assets/fonts/BIZUDPGothic-Bold.ttf",
} as const;
const zenMaruGothicFonts = {
  regular: "./assets/fonts/ZenMaruGothic-Regular.ttf",
  bold: "./assets/fonts/ZenMaruGothic-Bold.ttf",
} as const;
const shipporiMinchoFonts = {
  regular: "./assets/fonts/ShipporiMincho-Regular.ttf",
  bold: "./assets/fonts/ShipporiMincho-Bold.ttf",
} as const;

const jetBrainsMonoVariableFont = "./assets/fonts/JetBrainsMono-Variable.ttf";
const firaCodeVariableFont = "./assets/fonts/FiraCode-Variable.ttf";
const spaceMonoFonts = {
  regular: "./assets/fonts/SpaceMono-Regular.ttf",
  bold: "./assets/fonts/SpaceMono-Bold.ttf",
} as const;

interface AndroidFontDefinition {
  readonly path: string;
  readonly weight: number;
  readonly axes?: Readonly<Record<string, number>>;
}

interface AndroidFontEntry {
  readonly fontFamily: string;
  readonly fontDefinitions: AndroidFontDefinition[];
}

function variableUiFontEntries(prefix: string, path: string): AndroidFontEntry[] {
  return [
    {
      fontFamily: `${prefix}-Regular`,
      fontDefinitions: [{ path, weight: 400 }],
    },
    {
      fontFamily: `${prefix}-Medium`,
      fontDefinitions: [
        { path, weight: 400, axes: { wght: 500 } },
        { path, weight: 500 },
      ],
    },
    {
      fontFamily: `${prefix}-Bold`,
      fontDefinitions: [
        { path, weight: 400, axes: { wght: 700 } },
        { path, weight: 700 },
      ],
    },
  ];
}

function staticThreeWeightUiFontEntries(
  prefix: string,
  paths: { readonly regular: string; readonly medium: string; readonly bold: string },
): AndroidFontEntry[] {
  return [
    {
      fontFamily: `${prefix}-Regular`,
      fontDefinitions: [{ path: paths.regular, weight: 400 }],
    },
    {
      fontFamily: `${prefix}-Medium`,
      fontDefinitions: [
        { path: paths.medium, weight: 400 },
        { path: paths.medium, weight: 500 },
      ],
    },
    {
      fontFamily: `${prefix}-Bold`,
      fontDefinitions: [
        { path: paths.bold, weight: 400 },
        { path: paths.bold, weight: 700 },
      ],
    },
  ];
}

function staticTwoWeightUiFontEntries(
  prefix: string,
  paths: { readonly regular: string; readonly bold: string },
): AndroidFontEntry[] {
  return [
    {
      fontFamily: `${prefix}-Regular`,
      fontDefinitions: [
        { path: paths.regular, weight: 400 },
        { path: paths.regular, weight: 500 },
      ],
    },
    {
      fontFamily: `${prefix}-Bold`,
      fontDefinitions: [
        { path: paths.bold, weight: 400 },
        { path: paths.bold, weight: 700 },
      ],
    },
  ];
}

function variableMonoFontEntry(fontFamily: string, path: string): AndroidFontEntry {
  return {
    fontFamily,
    fontDefinitions: [
      { path, weight: 400 },
      { path, weight: 500 },
      { path, weight: 600 },
      { path, weight: 700 },
    ],
  };
}

function staticTwoWeightMonoFontEntry(
  fontFamily: string,
  paths: { readonly regular: string; readonly bold: string },
): AndroidFontEntry {
  return {
    fontFamily,
    fontDefinitions: [
      { path: paths.regular, weight: 400 },
      { path: paths.bold, weight: 700 },
    ],
  };
}

const widgetsPlugin: NonNullable<ExpoConfig["plugins"]>[number] = [
  "expo-widgets",
  {
    bundleIdentifier: `${iosBundleIdentifier}.widgets`,
    groupIdentifier: `group.${iosBundleIdentifier}`,
    enablePushNotifications: true,
    // Frequent updates need the iOS entitlement to avoid early throttling.
    frequentUpdates: true,
    // Android widgets are rendered natively via modules/t3-android-widgets (Glance) so each
    // appWidgetId supports independent styling, One UI sizing, and long-press configuration.
    enableAndroid: false,
    widgets: [
      {
        name: "SubscriptionUsage",
        displayName: "Subscription usage",
        description: "Subscription quotas from your connected trine environments.",
        ios: {
          configuration: {
            title: "Subscription usage",
            description:
              "Both shows Session and Weekly when available. The Lock Screen shows the tightest selected limit.",
            parameters: {
              codexPeriod: {
                title: "Codex limits",
                type: "enum",
                default: "auto",
                values: [
                  { name: "Both", value: "auto" },
                  { name: "Session", value: "session" },
                  { name: "Weekly", value: "weekly" },
                ],
              },
              claudePeriod: {
                title: "Claude limits",
                type: "enum",
                default: "auto",
                values: [
                  { name: "Both", value: "auto" },
                  { name: "Session", value: "session" },
                  { name: "Weekly", value: "weekly" },
                ],
              },
            },
          },
          supportedFamilies: [
            "systemSmall",
            "systemMedium",
            "systemLarge",
            "systemExtraLarge",
            "accessoryRectangular",
          ],
        },
        android: {
          minWidth: 250,
          minHeight: 180,
          minResizeWidth: 180,
          minResizeHeight: 130,
          targetCellWidth: 4,
          targetCellHeight: 3,
          resizeMode: "both",
          // The embedded layout renders before first launch; publishing replaces it with stored props.
          initialLayout: "./src/widgets/SubscriptionUsage.android.tsx",
        },
      },
      {
        name: "AgentActivity",
        displayName: "Agents",
        description: "Shows active and waiting trine agents.",
        android: {
          minWidth: 250,
          minHeight: 110,
          minResizeWidth: 130,
          minResizeHeight: 110,
          targetCellWidth: 4,
          targetCellHeight: 2,
          resizeMode: "both",
          // The embedded layout renders before first launch; publishing replaces it with stored props.
          initialLayout: "./src/widgets/AgentActivityWidget.android.tsx",
        },
        ios: {
          supportedFamilies: ["systemSmall", "systemMedium", "accessoryRectangular"],
          // Embeds the layout so the gallery preview and a new widget render
          // before the app has run once; the app replaces it on publish.
          initialLayout: "./src/widgets/AgentActivityWidget.tsx",
        },
      },
    ],
  },
];

const sharingPlugin: NonNullable<ExpoConfig["plugins"]>[number] = [
  "expo-sharing",
  {
    ios: {
      // Personal Teams cannot sign App Groups or extension targets; keep local builds usable.
      enabled: !isIosPersonalTeamBuild,
      extensionBundleIdentifier: `${iosBundleIdentifier}.sharing`,
      appGroupId: `group.${iosBundleIdentifier}`,
      activationRule: {
        supportsText: true,
        supportsWebUrlWithMaxCount: 1,
        supportsImageWithMaxCount: 8,
        supportsMovieWithMaxCount: 8,
        supportsFileWithMaxCount: 8,
      },
    },
    android: {
      enabled: true,
      singleShareMimeTypes: ["*/*"],
      multipleShareMimeTypes: ["*/*"],
    },
  },
];

// Match iOS PostScript names on Android so RN and the native composer share fonts before runtime loading.

const microphonePermission =
  "Allow trine to use your microphone for voice input and video recording.";

const config: ExpoConfig = {
  name: variant.appName,
  slug: "glasscode",
  platforms: ["ios", "android"],
  scheme: variant.scheme,
  version: repoEnv.GLASSCODE_MOBILE_VERSION ?? repoEnv.T3CODE_MOBILE_VERSION ?? "3.3.0",
  runtimeVersion: {
    // Skip costly fingerprinting on dev launches; preview and production OTAs require matching native projects.
    policy: runtimeVersionPolicy,
  },
  orientation: "portrait",
  icon: variant.assets.appIcon,
  backgroundColor: "#060a14",
  userInterfaceStyle: "dark",
  // Disable upstream Expo OTA updates by default; trine updates via GitHub Releases.
  updates: {
    enabled: otaUpdatesEnabled,
    ...(otaUpdatesEnabled && repoEnv.GLASSCODE_UPDATES_URL?.trim()
      ? { url: repoEnv.GLASSCODE_UPDATES_URL.trim() }
      : {}),
    checkAutomatically: "NEVER",
    fallbackToCacheTimeout: 0,
  },
  ios: {
    supportsTablet: true,
    requireFullScreen: process.env.T3_SHOWCASE_CAPTURE_BUILD === "1",
    bundleIdentifier: iosBundleIdentifier,
    ...(iosBuildNumber ? { buildNumber: iosBuildNumber } : {}),
    entitlements: {
      "keychain-access-groups": [`$(AppIdentifierPrefix)${iosBundleIdentifier}`],
    },
    infoPlist: {
      UISupportedInterfaceOrientations: [
        "UIInterfaceOrientationPortrait",
        "UIInterfaceOrientationLandscapeLeft",
        "UIInterfaceOrientationLandscapeRight",
      ],
      NSAppTransportSecurity: {
        NSAllowsArbitraryLoads: true,
      },
      NSLocalNetworkUsageDescription:
        "Allow trine to connect to coding agent servers on your local network or tailnet.",
      UIViewControllerBasedStatusBarAppearance: true,
      NSPhotoLibraryAddUsageDescription:
        "Allow trine to save images and videos to your photo library.",
      // System picture in picture needs background audio to start and survive outside the app.
      UIBackgroundModes: ["audio"],
      LSApplicationQueriesSchemes: ["tailscale", "parsec", "itms-beta"],
      ITSAppUsesNonExemptEncryption: false,
      "UISupportedInterfaceOrientations~ipad": [
        "UIInterfaceOrientationPortrait",
        "UIInterfaceOrientationPortraitUpsideDown",
        "UIInterfaceOrientationLandscapeLeft",
        "UIInterfaceOrientationLandscapeRight",
      ],
    },
  },
  android: {
    icon: variant.assets.appIcon,
    package: variant.androidPackage,
    ...(androidVersionCode ? { versionCode: androidVersionCode } : {}),
    ...(repoEnv.T3CODE_ANDROID_GOOGLE_SERVICES_FILE
      ? { googleServicesFile: repoEnv.T3CODE_ANDROID_GOOGLE_SERVICES_FILE }
      : {}),
    adaptiveIcon: {
      backgroundColor: variant.assets.androidAdaptiveBackgroundColor,
      backgroundImage: variant.assets.androidAdaptiveBackgroundImage,
      foregroundImage: variant.assets.androidAdaptiveForeground,
      monochromeImage: variant.assets.androidMonochromeIcon,
    },
    // JS back dispatch needs RN's Android 16 shim and withAndroidPredictiveBackCompat on Android 13-15.
    predictiveBackGestureEnabled: true,
    // expo-sensors declares this for its pedometer, which the app does not use.
    blockedPermissions: ["android.permission.ACTIVITY_RECOGNITION"],
  },
  web: {
    favicon: variant.assets.appIcon,
  },
  plugins: [
    "expo-asset",
    [
      "expo-font",
      {
        ios: {
          fonts: [
            interVariableFont,
            ibmPlexMonoFonts.regular,
            ibmPlexMonoFonts.medium,
            ibmPlexMonoFonts.semibold,
            dmSansFonts.regular,
            dmSansFonts.medium,
            dmSansFonts.bold,
            mesloFonts.regular,
            mesloFonts.bold,
            plusJakartaSansVariableFont,
            ibmPlexSansVariableFont,
            spaceGroteskFonts.regular,
            spaceGroteskFonts.medium,
            spaceGroteskFonts.bold,
            outfitVariableFont,
            nunitoVariableFont,
            loraVariableFont,
            newsreaderVariableFont,
            bizUdpGothicFonts.regular,
            bizUdpGothicFonts.bold,
            zenMaruGothicFonts.regular,
            zenMaruGothicFonts.bold,
            shipporiMinchoFonts.regular,
            shipporiMinchoFonts.bold,
            jetBrainsMonoVariableFont,
            firaCodeVariableFont,
            spaceMonoFonts.regular,
            spaceMonoFonts.bold,
          ],
        },
        android: {
          fonts: [
            ...variableUiFontEntries("Inter", interVariableFont),
            {
              fontFamily: "IBMPlexMono-Regular",
              fontDefinitions: [
                { path: ibmPlexMonoFonts.regular, weight: 400 },
                { path: ibmPlexMonoFonts.medium, weight: 500 },
                { path: ibmPlexMonoFonts.semibold, weight: 600 },
                { path: ibmPlexMonoFonts.semibold, weight: 700 },
              ],
            },
            {
              fontFamily: "DMSans-Regular",
              fontDefinitions: [{ path: dmSansFonts.regular, weight: 400 }],
            },
            {
              fontFamily: "DMSans-Medium",
              fontDefinitions: [{ path: dmSansFonts.medium, weight: 500 }],
            },
            {
              fontFamily: "DMSans-Bold",
              // Android picks fallback glyphs (such as Vietnamese) at the requested weight, so bold text
              // asks for 700; the 400 entry lets a relative bold step (Typeface.BOLD) land on 700 too.
              fontDefinitions: [
                { path: dmSansFonts.bold, weight: 400 },
                { path: dmSansFonts.bold, weight: 700 },
              ],
            },
            // One family for both weights, as on iOS, so fontWeight picks the bold file.
            staticTwoWeightMonoFontEntry("MesloLGS-NF-Regular", mesloFonts),
            ...variableUiFontEntries("PlusJakartaSans", plusJakartaSansVariableFont),
            ...variableUiFontEntries("IBMPlexSans", ibmPlexSansVariableFont),
            ...staticThreeWeightUiFontEntries("SpaceGrotesk", spaceGroteskFonts),
            ...variableUiFontEntries("Outfit", outfitVariableFont),
            ...variableUiFontEntries("Nunito", nunitoVariableFont),
            ...variableUiFontEntries("Lora", loraVariableFont),
            ...variableUiFontEntries("NewsreaderRoman", newsreaderVariableFont),
            ...staticTwoWeightUiFontEntries("BIZUDPGothic", bizUdpGothicFonts),
            ...staticTwoWeightUiFontEntries("ZenMaruGothic", zenMaruGothicFonts),
            ...staticTwoWeightUiFontEntries("ShipporiMincho", shipporiMinchoFonts),
            variableMonoFontEntry("JetBrainsMonoRoman-Regular", jetBrainsMonoVariableFont),
            variableMonoFontEntry("FiraCode-Regular", firaCodeVariableFont),
            staticTwoWeightMonoFontEntry("SpaceMono-Regular", spaceMonoFonts),
          ],
        },
      },
    ],
    "expo-secure-store",
    "expo-sqlite",
    ...(isIosPersonalTeamBuild
      ? [sharingPlugin]
      : ["./plugins/withShareExtensionDisplayName.cjs", sharingPlugin]),
    [
      "expo-notifications",
      {
        icon: variant.assets.androidNotificationIcon,
        color: variant.assets.androidNotificationColor,
        mode: APP_VARIANT === "development" ? "development" : "production",
      },
    ],
    // Gate Clerk here: withoutIosPersonalTeamCapabilities runs too early to strip its entitlement.
    ["@clerk/expo", { theme: "./clerk-theme.json", appleSignIn: !isIosPersonalTeamBuild }],
    "expo-web-browser",
    [
      "expo-quick-actions",
      {
        androidIcons: {
          shortcut_icon: {
            foregroundImage: variant.assets.androidAdaptiveForeground,
            backgroundColor: variant.assets.androidAdaptiveBackgroundColor,
            backgroundImage: variant.assets.androidAdaptiveBackgroundImage,
          },
        },
      },
    ],
    [
      "expo-audio",
      {
        microphonePermission,
        recordAudioAndroid: true,
        enableBackgroundPlayback: true,
        enableBackgroundRecording: false,
      },
    ],
    [
      "expo-camera",
      {
        cameraPermission:
          "Allow trine to use your camera to scan pairing QR codes and capture photos and videos to attach.",
        microphonePermission,
        barcodeScannerEnabled: true,
        recordAudioAndroid: true,
      },
    ],
    [
      "expo-image-picker",
      {
        photosPermission: false,
        // `false` makes this plugin add RECORD_AUDIO to blockedPermissions, breaking Android dictation.
        microphonePermission,
      },
    ],
    [
      "expo-splash-screen",
      {
        // LaunchRevealOverlay owns the animated trine emblem; keep native splash solid #060a14
        // with a transparent icon so the static app icon never flashes before or instead of reveal.
        image: variant.assets.splashIcon,
        resizeMode: "contain",
        backgroundColor: "#060a14",
        imageWidth: 16,
        dark: {
          image: variant.assets.splashIcon,
          backgroundColor: "#060a14",
        },
        android: {
          // Explicit 1dp transparent shape prevents Android 12+ OEM launchers from falling back
          // to the static launcher icon when windowSplashScreenAnimatedIcon has no intrinsic size.
          drawable: {
            icon: variant.assets.androidSplashDrawable,
          },
          image: undefined,
          backgroundColor: "#060a14",
          dark: {
            image: undefined,
            backgroundColor: "#060a14",
          },
        },
      },
    ],
    [
      "expo-build-properties",
      {
        android: {
          minSdkVersion: 24,
          // SDK 58 lacks Kotlin 2.3's runtime-inert annotation. R8 needs explicit InputMerger constructors for widgets.
          extraProguardRules: [
            "-dontwarn kotlin.MustUseReturnValues",
            "-keep class * extends androidx.work.InputMerger { <init>(); }",
          ].join("\n"),
        },
        ios: {
          deploymentTarget: "18.0",
          // AppCheckCore 11.3+ includes Swift and needs module maps for these Objective-C dependencies.
          extraPods: [
            { name: "GoogleUtilities", modular_headers: true },
            { name: "RecaptchaInterop", modular_headers: true },
          ],
        },
      },
    ],
    "./plugins/withIosCocoaPodsUuidCache.cjs",
    // Compile out the unused pedometer to avoid an iOS motion purpose string.
    ["expo-sensors", { motionPermission: false }],
    // Mods run in reverse order; expo-widgets must create and wipe the target before assets are added.
    ...(!isIosPersonalTeamBuild ? ["./plugins/withWidgetLogoAsset.cjs", widgetsPlugin] : []),
    "./plugins/withAndroidGlassWidgets.cjs",
    "./plugins/withAndroidMobileHost.cjs",
    "./plugins/withTrineAppIcons.cjs",
    "./plugins/withAndroidTamaBle.cjs",
    "./plugins/withAndroidNetworkSecurityConfig.cjs",
    "./plugins/withAndroidBaselineProfile.cjs",
    "./plugins/withAndroidOptionalHardwareFeatures.cjs",
    "./plugins/withAndroidGradleHeap.cjs",
    "./plugins/withAndroidInputBackground.cjs",
    "./plugins/withAndroidModernPopupMenu.cjs",
    "./plugins/withAndroidModernAlertDialog.cjs",
    "./plugins/withAndroidPredictiveBackCompat.cjs",
    // MainActivity mods run in reverse order; extend the tablet-orientation override.
    "./plugins/withAndroidWindowDisplayMetrics.cjs",
    "./plugins/withAndroidTabletOrientation.cjs",
    "./plugins/withAndroidHardwareKeyboard.cjs",
    "./plugins/withAndroidFreshLaunchIntent.cjs",
    ...(isIosPersonalTeamBuild ? ["./plugins/withoutIosPersonalTeamCapabilities.cjs"] : []),
  ],
  extra: {
    appVariant: APP_VARIANT,
    iosPersonalTeamBuild: isIosPersonalTeamBuild,
    glasscode: {
      repository: "lingmulongtai/GlassCode",
      unofficialFork: true,
    },
    relay: {
      url: repoEnv.T3CODE_RELAY_URL ?? null,
    },
    clerk: {
      publishableKey: repoEnv.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ?? null,
      jwtTemplate: repoEnv.EXPO_PUBLIC_CLERK_JWT_TEMPLATE ?? null,
    },
    // Clerk reads these exact names at prebuild. Omit unset values: manifest null becomes truthy {}.
    EXPO_PUBLIC_CLERK_GOOGLE_WEB_CLIENT_ID: repoEnv.EXPO_PUBLIC_CLERK_GOOGLE_WEB_CLIENT_ID,
    EXPO_PUBLIC_CLERK_GOOGLE_IOS_CLIENT_ID: repoEnv.EXPO_PUBLIC_CLERK_GOOGLE_IOS_CLIENT_ID,
    EXPO_PUBLIC_CLERK_GOOGLE_ANDROID_CLIENT_ID: repoEnv.EXPO_PUBLIC_CLERK_GOOGLE_ANDROID_CLIENT_ID,
    EXPO_PUBLIC_CLERK_GOOGLE_IOS_URL_SCHEME: repoEnv.EXPO_PUBLIC_CLERK_GOOGLE_IOS_URL_SCHEME,
    observability: {
      tracesUrl: repoEnv.EXPO_PUBLIC_OTLP_TRACES_URL ?? "https://api.axiom.co/v1/traces",
      tracesDataset: repoEnv.EXPO_PUBLIC_OTLP_TRACES_DATASET ?? null,
      tracesToken: repoEnv.EXPO_PUBLIC_OTLP_TRACES_TOKEN ?? null,
    },
    eas: {
      projectId: observeProjectId,
      observe: { endpointUrl: observeEndpointUrl },
    },
  },
  experiments: {
    // Metro only runs babel-plugin-react-compiler when this is set; see src/reactCompilerCoverage.test.ts.
    reactCompiler: true,
  },
};

export default config;
