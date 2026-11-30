<p align="center">
  <img src="./apps/mobile/assets/glasscode-icon-prod.png" width="88" height="88" alt="GlassCode icon" />
</p>

<h1 align="center">GlassCode</h1>

<p align="center"><strong>Unofficial Android Liquid Glass edition</strong> derived from the MIT-licensed <a href="https://github.com/pingdotgg/t3code">pingdotgg/t3code</a> source code.</p>

> **Unofficial Fork Notice (`TRADEMARK.md`)**  
> GlassCode is an independent personal fork and custom Android build based on the MIT-licensed source code of T3 Code (`pingdotgg/t3code`). It is **not affiliated with, endorsed by, sponsored by, or maintained by T3 Tools, Inc.** All official T3 Code branding, icons, and package identifiers have been replaced so GlassCode installs side-by-side (`com.lingmulongtai.glasscode`) without colliding with official T3 Code (`com.t3tools.t3code`).

---

## What Makes GlassCode Different on Android

GlassCode rebuilds the Android experience around the **[CodexBar-android](https://github.com/lingmulongtai/CodexBar-android)** / **[LiquidGlass-Android-Kit](https://github.com/lingmulongtai/LiquidGlass-Android-Kit)** design system:

- **Native AGSL Real-Time Liquid Glass (`modules/t3-liquid-glass`)**
  - Hardware `RenderNode` dual-channel (`WALLPAPER` + `CONTENT`) backdrop sampling with AGSL `RuntimeShader` refractive edge bending, RGB chromatic dispersion, diagonal `0.8dp` specular rim highlights, and frosted blur on Android 13+ (with smooth blur on Android 12 and clean fallback on older versions).
  - Strict nested-glass suppression so cards inside sheets never double-resample.
- **Daily Unsplash Photography Backdrop**
  - Rotates curated Unsplash ambient photography daily behind every frosted glass card, pinned header, conversation veil, and floating tab bar (plus optional encrypted personal Unsplash Editorial API key in **Settings → Appearance** and scroll-end attribution footer).
- **CodexBar Floating Navigation & Continuous Horizontal Swipe Pager**
  - Floating bottom `GlassNavigationBar` with Glisse press-and-drag lifted lens and spring settle.
  - Continuous finger-following horizontal swipe between workspace tabs (`WorkspaceTabPanes.android.tsx`) synced live to the glass tab indicator pill.
- **Glisse Tactile Controls & Android `SegmentTick` Haptics**
  - Custom Liquid Glass switches, sliders, segmented controls, buttons, frosted `ComposerSurface`, `GlassTopBar` black-to-clear refractive headers, and a refractive glass FAB — backed by single-pulse `SegmentTick` haptics with an 80 ms coalescing gate.
- **Inter + IBM Plex Mono Typography & Dev Glass Tuning**
  - Bundled `Inter-Variable.ttf` and `IBMPlexMono` (`Regular`/`Medium`/`SemiBold`) fonts on Android.
  - Full CodexBar **Dev glass tuning** screen (**Settings → Appearance → Dev glass tuning**) with global animation speed (`0.25×`–`3×`) and 4-group × 8-parameter live AGSL tuning (`frost`, `bend`, `dispersion`, `bendReach`, `rimShine`, `saturation`, `opacity`, `rimOpacity`).
- **Coexistence, Connectivity & In-App GitHub Release Updates**
  - Independent Android package IDs (`com.lingmulongtai.glasscode`, `.preview`, `.dev`) and URL schemes (`glasscode://`) so it installs cleanly alongside official T3 Code.
  - Works with local LAN / Tailscale servers as well as public **T3 Connect** relay & Clerk sign-in (configured via `.env.example` in CI or local builds).
  - Upstream Expo OTA updates disabled by default; includes a CodexBar-style **GitHub Releases APK updater** in **Settings → About**.

---

## Install & Build Android APK

### Download from GitHub Releases / Actions

1. Download the latest `GlassCode-v*.apk` from [Releases](https://github.com/lingmulongtai/GlassCode/releases) (or from the latest **GlassCode Android APK** GitHub Actions workflow artifact).
2. Install directly on your Android device (Android 13+ recommended for full AGSL refraction).
3. Inside **Settings → About**, tap **Check for GitHub update** anytime to download and install newer releases in-app.

### Build Locally

Requirements: Node.js 26, pnpm 12.14.0, Java 21, Android SDK.

```bash
pnpm install
# Optional: enable public T3 Connect relay & Clerk client configuration
cp .env.example .env

# Typecheck & verify tests
./node_modules/.bin/vp run --filter @t3tools/mobile typecheck
./node_modules/.bin/vp run --filter @t3tools/mobile test

# Prebuild & assemble Android Release APK
cd apps/mobile
EXPO_NO_GIT_STATUS=1 pnpm exec expo prebuild --clean --platform android
cd android
./gradlew :t3-liquid-glass:testDebugUnitTest assembleRelease
```

The signed APK is output at `apps/mobile/android/app/build/outputs/apk/release/app-release.apk`.

### Trigger Automated Cloud APK Build (GitHub Actions)

Run the **GlassCode Android APK** workflow manually from the Actions tab (or push a `v*` tag to publish a GitHub Release automatically with `SHA256SUMS.txt`). To sign releases with your own persistent upload keystore, set repository secrets:

- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

---

## Keeping Up to Date with Upstream

```bash
git fetch upstream
git rebase upstream/main   # or merge upstream/main
```

The native Liquid Glass implementation lives cleanly in `apps/mobile/modules/t3-liquid-glass/` and `apps/mobile/src/features/liquid-glass/` to minimize upstream merge conflicts.

## License & Attribution

- Source code is licensed under the [MIT License](./LICENSE), derived from [pingdotgg/t3code](https://github.com/pingdotgg/t3code).
- Liquid Glass AGSL shader & Glisse control architecture inspired by [CodexBar-android](https://github.com/lingmulongtai/CodexBar-android) and [LiquidGlass-Android-Kit](https://github.com/lingmulongtai/LiquidGlass-Android-Kit).
- Third-party font notices (`Inter`, `IBM Plex Mono`) are documented in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
