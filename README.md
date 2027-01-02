<div align="center">
  <p>
    <img src="./apps/mobile/assets/glasscode-icon-prod.png" width="96" height="96" alt="trine Light icon" />
    &nbsp;&nbsp;&nbsp;
    <img src="./apps/mobile/assets/trine-icon-dark.png" width="96" height="96" alt="trine Dark icon" />
  </p>
  <h1>trine</h1>
  <p><strong>Your coding agents and personal companions, behind real Liquid Glass.</strong></p>
  <p><sub>日本語版 README は <a href="./README.ja.md"><strong>こちら (README.ja.md)</strong></a></sub></p>
  <p>
    An open-source, unofficial mobile client fork of <a href="https://github.com/pingdotgg/t3code">T3 Code</a> (formerly GlassCode) for <strong>Android, iOS, and iPadOS</strong> — crafted with QuartzCore-grade Liquid Glass optics, a floating Threebot companion, Tama3code BLE wireless OTA, multi-agent orchestration, a GitHub Bento dashboard, and a live cross-device system monitor.
  </p>
  <p>
    <strong>English</strong> · <a href="./README.ja.md">日本語</a>
  </p>
  <p>
    <a href="https://github.com/lingmulongtai/trine/releases/latest"><img src="https://img.shields.io/github/v/release/lingmulongtai/trine?style=for-the-badge&amp;label=Release&amp;color=6E9BFF" alt="Latest release" /></a>
    <a href="https://github.com/lingmulongtai/trine/releases"><img src="https://img.shields.io/github/downloads/lingmulongtai/trine/total?style=for-the-badge&amp;color=2F6BFF" alt="Total downloads" /></a>
    <img src="https://img.shields.io/badge/Android-8.0%2B%20%C2%B7%20AGSL%2013%2B-3DDC84?style=for-the-badge&amp;logo=android&amp;logoColor=white" alt="Android 8.0+, AGSL refraction on Android 13+" />
    <img src="https://img.shields.io/badge/iOS%20%26%20iPadOS-TestFlight-111827?style=for-the-badge&amp;logo=apple&amp;logoColor=white" alt="iOS and iPadOS TestFlight" />
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-lightgrey?style=for-the-badge" alt="MIT license" /></a>
  </p>
  <p>
    <a href="https://github.com/lingmulongtai/trine/releases/latest"><strong>Download Latest APK (v3.3.0)</strong></a>
    ·
    <a href="#see-it-move">Live Demos</a>
    ·
    <a href="#floating-threebot-companion--bot-chats">Threebot Companion</a>
    ·
    <a href="#quartzcore-grade-liquid-glass--live-craft">Liquid Glass</a>
    ·
    <a href="#tama3code-ble-companion--wireless-ota">Tama3code OTA</a>
    ·
    <a href="#original-t3-code-vs-trine-v310">Before &amp; After</a>
    ·
    <a href="#install--build">Install &amp; Build</a>
  </p>
  <br />
  <img src="./docs/readme/trine-hero.webp" width="100%" alt="trine v3.1.0 showcase: Look Studio, Chats with floating Threebot companion orb, and directional Liquid Glass Bot chat bubbles" />
</div>

<br />

> [!IMPORTANT]
> **Unofficial Community Fork ([TRADEMARK.md](./TRADEMARK.md))**
>
> **trine** (formerly GlassCode) is an independent, unofficial community fork of **T3 Code** (`pingdotgg/t3code`) and is **not affiliated with, endorsed by, or sponsored by Ping Labs / T3 Tools**.
> In accordance with [TRADEMARK.md](./TRADEMARK.md), trine uses distinct branding, the `01` mark, and independent package IDs (`com.lingmulongtai.glasscode` preserved for seamless in-place upgrades). All upstream copyright and license notices remain intact.

---

## See It Move

Unedited screen recordings captured directly from the signed **`trine v3.1.0`** production build on Android 15.

<table>
  <tr>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/demo-threebot-companion.webp" width="265" alt="Threebot companion orb iOS PiP drag, Look Studio live customization, and instant jump to Bot Liquid Glass chat" /><br /><br />
      <strong>Threebot PiP Companion &amp; Look Studio</strong><br />
      <sub>Unrestricted iOS PiP damped drag, live skin &amp; expression morphing, and 0ms entry into directional Liquid Glass Bot chats</sub>
    </td>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/demo-liquid-glass-tabs.webp" width="265" alt="Floating Liquid Glass tab bar refracting GitHub, Usage, and Settings with unified 01 headers" /><br /><br />
      <strong>Liquid Glass Tab Bar &amp; Unified <code>01</code> Headers</strong><br />
      <sub>Real-time AGSL optical refraction across Chats, GitHub Bento, Usage Limits, and Settings with locked <code>Inter-Bold</code> brand headers</sub>
    </td>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/demo-ascii-glass.webp" width="265" alt="Live animated ASCII Animals butterflies refracting in real time behind Liquid Glass cards and Winter composer" /><br /><br />
      <strong>Real-Time AGSL Refraction over ASCII Animals</strong><br />
      <sub>30 fps live ASCII butterflies streaming through native Android <code>RenderNode</code> refraction behind every card, header, and tab pill</sub>
    </td>
  </tr>
</table>

---

## Floating Threebot Companion & Bot Chats

Keep your always-on **[Threebot](https://threebot.dev/)** companions one tap away — cleanly separated from your coding threads, with zero layout flash and full native Liquid Glass sheets.

<table>
  <tr>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/trine-bot-thread.webp" width="265" alt="trine Bot thread with directional Liquid Glass User and Bot chat bubbles and floating companion orb" /><br /><br />
      <strong>Directional Liquid Glass Bot Chats</strong><br />
      <sub>Opposing frosted glass User (<code>bottomRight: 6dp</code>) &amp; Bot (<code>bottomLeft: 6dp</code>) bubbles, centered floating orb + glass name pill, and instant 0ms cached entry</sub>
    </td>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/trine-look-studio.webp" width="265" alt="Look Studio translucent Liquid Glass sheet with skins, cat ears, expressions, and pinch sizing" /><br /><br />
      <strong>Look Studio (Long-Press)</strong><br />
      <sub>8 luminous skins, seamless 96-segment Round / Cat ears / Droopy silhouettes, 24 expressions, EN/JA natural-language look prompts, and 2-finger pinch sizing (44–96dp)</sub>
    </td>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/trine-new-bot.webp" width="265" alt="New Bot translucent Liquid Glass sheet with authoritative Threebot environment selector" /><br /><br />
      <strong>Multi-Machine New Bot Picker</strong><br />
      <sub>Create new Bots directly on your gateway or any linked remote machine (<code>/api/machines</code>) inside native translucent Liquid Glass sheets</sub>
    </td>
  </tr>
</table>

- **iOS PiP Damped Drag Physics**: Drag the companion orb freely anywhere on screen with progressive edge rubber-banding, momentum-projected left/right edge snapping, 3D directional gaze tracking, and persisted dock placement.
- **8 Randomized Playful Tap Reactions**: Every tap triggers a varied expression and micro-motion (`wink`, `happy`, `cheeky`, `surprised`, `excited`, `curious`, `love`, `cat_purr`) with zero continuous idle GPU loops.
- **Clean Chats Separation**: Bot threads and dedicated Bot workspaces stay tucked behind the companion orb so your Home Chats list stays strictly focused on coding projects.

---

## QuartzCore-Grade Liquid Glass & Live Craft

An Android 13+ AGSL `RuntimeShader` optical engine ported and tuned to match Apple's QuartzCore Liquid Glass — paired with native iOS/iPadOS Liquid Glass parity across every screen, sheet, popover, bubble, and control.

<table>
  <tr>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/trine-ascii.webp" width="265" alt="Live ASCII Animals butterflies refracting behind Liquid Glass thread cards and circular Compose button" /><br /><br />
      <strong>Tilt-Reactive Optics &amp; Live Backdrops</strong><br />
      <sub>24-tap Vogel disk blur, 7-band corner dispersion, gravity-driven specular rim light (0 Hz sleep at rest), daily Unsplash photography, and 30 fps live ASCII Animals refraction</sub>
    </td>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/trine-appearance.webp" width="265" alt="Appearance settings showing Light and Dark 01 app icon switcher, accent colors, and composer effects" /><br /><br />
      <strong>Light / Dark <code>01</code> Icons &amp; Clarity Tuning</strong><br />
      <sub>Switch launcher icons in-app on Android (<code>activity-alias</code>) and iOS (<code>AppIconDark</code>), pick custom HEX accents, and dial <code>Regular / Clear</code> glass clarity from 0% to 100%</sub>
    </td>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/trine-seasons.webp" width="265" alt="Four-Season physics composer settings showing Winter snowfall over the composer" /><br /><br />
      <strong>4-Season Physics Composer</strong><br />
      <sub>Roll &amp; stack Winter snowmen, part Spring wildflowers, splash shallow-water Summer waves with darting minnows, or rake Autumn maple leaves right inside the composer</sub>
    </td>
  </tr>
</table>

---

## Tama3code BLE Companion & Wireless OTA

Pair directly with **[Tama3code](https://github.com/lingmulongtai/Tama3code)** (Waveshare ESP32-S3 1.75″ round AMOLED desk & pocket companion) over **Bluetooth LE** — zero Wi-Fi hotspot or PC bridge required.

<table>
  <tr>
    <td align="center" width="36%" valign="top">
      <img src="./docs/readme/trine-tama3code.webp" width="265" alt="Tama3code Bluetooth companion settings with automatic firmware update checks and wireless BLE OTA" />
    </td>
    <td width="64%" valign="top">
      <h3>Hardware Meets Mobile over BLE GATT</h3>
      <pre>T3 Code Server(s) ◄── WS / RPC ──► trine (Phone) ◄── BLE GATT ──► Tama3code (ESP32-S3)</pre>
      <ul>
        <li><strong>Always-On Pocket Sync</strong>: Streams AI usage limits, active chats, pull requests, and wake alerts straight to your desk display over a low-power foreground BLE bridge.</li>
        <li><strong>Hardware Voice to Thread</strong>: Streams IMA ADPCM audio directly from Tama3code's microphone into live trine captions and agent turns.</li>
        <li><strong>Automatic Firmware Update Checks</strong>: Every time Tama3code connects, trine checks GitHub Releases automatically and posts a tappable OS update alert + Liquid Glass update sheet when a newer release ships.</li>
        <li><strong>Wireless Phone BLE OTA</strong>: Verifies firmware <code>SHA-256</code> on the phone before transfer and flashes directly over BLE GATT with sliding-window NAK recovery and automatic ESP-IDF dual-partition rollback protection.</li>
      </ul>
    </td>
  </tr>
</table>

---

## GitHub Bento, Usage Limits & Live System Monitor

Everything you need to track code velocity, subscription quotas, and machine health — built right into the floating Liquid Glass tab bar with unified `[01]` headers.

<table>
  <tr>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/trine-github.webp" width="265" alt="GitHub Bento dashboard with profile, commit pace delta, and contribution heatmap" /><br /><br />
      <strong>Zero-Auth GitHub Bento</strong><br />
      <sub>Reuses your paired server's GitHub session (or public profile) with 7d/30d commit pace, contribution calendar, in-app repo/README/code viewer, and header switching between <code>GitHub</code> / <code>Pull requests</code> / <code>Issues</code></sub>
    </td>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/trine-usage.webp" width="265" alt="Usage Limits view with provider-colored bars, elapsed pace ticks, and reverse-calculated token estimates" /><br /><br />
      <strong>All-Time Usage &amp; Smart Limits</strong><br />
      <sub>Cost, Tokens, and Limits across <code>24h / 7d / 30d / 90d / All</code> with pace ticks, estimated remaining tokens, Gemini Helium pricing, and directional rolling numbers</sub>
    </td>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/trine-system-monitor.webp" width="265" alt="Live cross-device System Monitor showing CPU, Memory, Storage, Wi-Fi, Battery, and Thermal cards" /><br /><br />
      <strong>Cross-Device System Monitor</strong><br />
      <sub>Live per-core CPU, Memory, GPU, Disk, Network, Battery, and Thermal graphs across Windows PCs, Apple Silicon Macs, Android, and iOS — with up to 6-month recorded history &amp; 1-tap PC cleanup</sub>
    </td>
  </tr>
</table>

---

## More Built-In Superpowers

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>Multi-Model Parallel Compare</h3>
      Pick up to 4 models across any provider (with saved combos &amp; optional worktree isolation), stream side-by-side inside a unified Liquid Glass compare card, and adopt the best thread in one tap.
    </td>
    <td width="50%" valign="top">
      <h3>Team Mode &amp; Study Studio</h3>
      Switch any chat between <strong>Standard</strong>, <strong>Team</strong> (writer + independent reviewers right in the timeline), and <strong>Study</strong> (Explain / Socratic / Exam / Deep dive with interactive quizzes, flashcards &amp; narrated lessons).
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>On-Device Mobile Host &amp; Offline Voice</h3>
      Run chats directly on your phone with zero PC (ChatGPT / Claude / Copilot / Grok / Gemini / OpenRouter), dictate privately offline via bundled <code>transcribe.cpp</code>, and share via LAN/Tailscale QR.
    </td>
    <td width="50%" valign="top">
      <h3>Rich Media, PPTX Stage &amp; Dashed Queues</h3>
      Inline dashed pending bubbles for queued messages &amp; voice waits, native X / Instagram / YouTube embed previews, custom Liquid Glass Video HUD, interactive <code>.pptx</code> slide stage, and a WhatsApp-style Media/Docs/Links gallery.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Private Temporary Chats</h3>
      One-tap isolated non-git scratch chats seeded with memory-isolation guards so throwaway explorations never pollute your workspace or agent memory.
    </td>
    <td width="50%" valign="top">
      <h3>Signed Self-Updating Builds</h3>
      Every <code>v*</code> tag ships a signed, <code>SHA-256</code>-verified Android APK with in-app self-updates alongside automated Xcode 26 iOS/iPadOS TestFlight uploads.
    </td>
  </tr>
</table>

---

## Seamless Tablet & iPad Split View

Landscape split view lets your full-bleed wallpaper or live **ASCII Animals** scene flow continuously across both panes with zero opaque seams, paired with a full-width seasonal composer and configurable `Left` / `Right` sidebar placement.

<div align="center">
  <img src="./docs/readme/trine-tablet-split.webp" width="840" alt="trine v3.1.0 landscape tablet split-view with continuous ASCII Animals backdrop and full-width Winter composer" />
</div>

---

## Original T3 Code vs. trine (`v3.1.0`)

Side-by-side comparison captured across the exact same showcase environments (`Moonbase Terminal`, `Suspense Station`, `Kernel Cabin`).

<table>
  <thead>
    <tr>
      <th width="16%">Screen</th>
      <th width="42%">Original T3 Code</th>
      <th width="42%">trine v3.1.0 (Liquid Glass)</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td>
        <strong>Threads / Chats</strong><br />
        <sub>Unified <code>01</code> brand header, grouped project folders, floating Threebot orb, and Liquid Glass tab bar</sub>
      </td>
      <td align="center">
        <img src="./docs/readme/original-threads.webp" width="240" alt="Original T3 Code threads screen" />
      </td>
      <td align="center">
        <img src="./docs/readme/trine-chats.webp" width="240" alt="trine v3.1.0 Chats screen" />
      </td>
    </tr>
    <tr>
      <td>
        <strong>Thread &amp; Composer</strong><br />
        <sub>Directional Liquid Glass user bubble, stationary glass header, live machine pill, and frosted composer</sub>
      </td>
      <td align="center">
        <img src="./docs/readme/original-thread.webp" width="240" alt="Original T3 Code thread screen" />
      </td>
      <td align="center">
        <img src="./docs/readme/trine-thread.webp" width="240" alt="trine v3.1.0 coding thread screen" />
      </td>
    </tr>
    <tr>
      <td>
        <strong>Review Changes</strong><br />
        <sub>High-contrast unified dark diff viewer under a stationary Liquid Glass header</sub>
      </td>
      <td align="center">
        <img src="./docs/readme/original-review.webp" width="240" alt="Original T3 Code review screen" />
      </td>
      <td align="center">
        <img src="./docs/readme/trine-review.webp" width="240" alt="trine v3.1.0 Review Changes screen" />
      </td>
    </tr>
    <tr>
      <td>
        <strong>Environments</strong><br />
        <sub>Front-facing hardware portraits for connected Macs, PCs, and This device on frosted Bento tiles</sub>
      </td>
      <td align="center">
        <img src="./docs/readme/original-environments.webp" width="240" alt="Original T3 Code environments screen" />
      </td>
      <td align="center">
        <img src="./docs/readme/trine-environments.webp" width="240" alt="trine v3.1.0 Environments screen" />
      </td>
    </tr>
    <tr>
      <td>
        <strong>Remote Terminal</strong><br />
        <sub>Interactive remote PTY with frosted glass controls and crisp high-contrast output</sub>
      </td>
      <td align="center">
        <img src="./docs/readme/original-terminal.webp" width="240" alt="Original T3 Code terminal screen" />
      </td>
      <td align="center">
        <img src="./docs/readme/trine-terminal.webp" width="240" alt="trine v3.1.0 Remote Terminal screen" />
      </td>
    </tr>
  </tbody>
</table>

---

## Recent Release Highlights

- **`v3.3.0` — Tablet Fleet/Triage Workspace, 3K Liquid Glass Power Mode, Context/Cache HUD, Quota Burn-Rate, Zero-Blind Approvals & Custom JSON Themes**: Fixes 2-line tablet glass card darkening, sidebar orb bounds, Usage Limits back/sidebar navigation, and cold split-view tab mounts; adds 3-tier **Liquid Glass Power Mode** (`Full` / `Balanced` / `Battery`) with 3K GPU blur optimization, **Triage 4-Col** & zoomable **Fleet Canvas** inside **Workflows**, **Context/5m Cache TTL/`tok/s`** HUD, **Quota Burn-Rate & Exhaustion ETA**, per-thread **CPU/RAM attribution**, **Same-File Conflict** banner, **Desktop-Active Alert Hold**, **Zero-Blind** diff/command approvals, single-pen redaction annotation, **Terminal Snippets**, **LAN > Tailscale > Relay** route priority, Threebot v0.1.72 memory/QR pairing, **Diff preferences**, and **t3themes.com / VS Code JSON** custom themes.
- **`v3.2.0` — Tama3code Headroom-Aware Voice Model Routing, Primary Bot Voice Default, Timestamps & History Pagination**: Adds a **Voice Model** selector (**Auto (Best available)** picking from the provider with the most quota headroom, **Thread default**, or explicit models) and **Voice Destination** picker defaulting to your primary Threebot bot across all 11 locales; filters subagents, remote delegates, and workflow runs out of Tama3code's chat list while prioritizing live connected environments with forced sync refresh; enriches BLE payloads with environment/project/status/branch/model metadata, relative timestamps, and paginated chat history; and finishes pointing default repository URLs to `lingmulongtai/trine`.
- **`v3.1.0` — Tama3code Wireless BLE OTA, iOS PiP Companion Physics, Full Liquid Glass Audit & Repo Bridge**: Adds automatic Tama3code firmware update checks, OS alerts, and SHA-256 verified wireless BLE OTA flashing; upgrades the floating Threebot orb to unrestricted iOS PiP damped drag + 8 randomized tap reactions + 0ms cached Bot threads hidden from Home Chats; migrates all Threebot sheets (with authoritative `/api/machines` New Bot picker), GitHub token sign-in, and opposing User/Bot chat bubbles to real directional Liquid Glass; unifies the persistent `01` mark & locked `Inter-Bold` header across every main tab; eliminates Waiting/Stop/Scroll-to-End bar jitter on thread open; and ships a dual-repo rename bridge (`GlassCode` ↔ `trine`).
- **`v3.0.0` — Rebrand to trine, Floating Threebot Companion, Look Studio & Gemini Helium Pricing**: Introduces the **trine** identity, C1-tangent `01` mark, in-app Light/Dark app icon switching, floating Threebot companion orb with Look Studio (8 skins, seamless cat/droopy ears, 24 expressions, EN/JA prompt styling), direct 1-tap Muse-style Bot threads, and full Gemini Helium usage scanning & pricing.

<details>
<summary><strong>Full changelog history (v2.4.13 – v2.4.96)</strong></summary>

- **`v2.4.96`**: Tilt-reactive Apple-grade AGSL Liquid Glass specular rim light (`0 Hz` stationary sleep), zero-lag 30 fps `WebMessagePort` ASCII Animals refraction, and fast decimated System Monitor Performance charts.
- **`v2.4.95`**: QuartzCore 24-tap Vogel disk blur, `Regular / Clear` clarity slider (`0%–100%`), live ASCII refraction in `RenderNode`, full-width physics-driven 4-Season composer effects, and tablet Device PiP default.
- **`v2.4.94`**: Inline dashed pending bubbles for queued messages, outbox sends, Update & Send waits, and voice transcription/cleanup waits.
- **`v2.4.93`**: Bounded convex AGSL lens optics with 7-band corner dispersion, unified Liquid Glass `MultiAgentPillCard` tree UI, Parallel Compare reasoning controls & attachments, and touch-reactive seasonal composers.
- **`v2.4.90 – v2.4.92`**: Multi-model Parallel Compare (up to 4 models, saved combos, worktrees), Fabric chat-open freeze fix (native-driver loop animations + CI guard), and 4-Season Composer Effects with live Settings preview.
- **`v2.4.86 – v2.4.89`**: Team Mode overhaul (Full-access default, subagent nesting, chronological timeline), NotebookLM-grade Study Mode & Study Studio, WhatsApp-style composer link previews, rich X/Instagram/YouTube embed cards, and overhauled Cinema Video Player.
- **`v2.4.77 – v2.4.85`**: Front-facing hardware portraits, bilingual EN/JA release notes, Team Mode on stock T3 servers, Agent Board, on-device Mobile Host (zero-PC direct API & OAuth subscriptions, Android Accessibility phone automation, LAN/Tailscale QR pairing), and cross-device mobile System Monitor.
- **`v2.4.53 – v2.4.76`**: Agent-made Android home-screen widgets, MCP Tools settings, Tailscale VPN auto-prompt, live PC & Blender screen viewer + Parsec hybrid, Temporary Chats, WhatsApp-style Media/Docs/Links gallery, interactive `.pptx` slide stage, Liquid Glass Video HUD, major battery-life & typing-latency overhauls, and full iPad/iOS Liquid Glass parity.
- **`v2.4.13 – v2.4.52`**: On-device offline speech recognition (`transcribe.cpp` / Cohere Transcribe 2), custom notification sounds, half-year System Monitor history & CPU/GPU temperature graphs, ASCII Animals animated background, GitHub Dashboard (`CodexBar-android` port), and Android 13+ AGSL Liquid Glass foundation.

</details>

---

## Install & Build

### Android APK (Recommended)

Signed release APKs (`trine-v*.apk`) and `SHA256SUMS.txt` are built automatically by [`.github/workflows/glasscode-android-apk.yml`](.github/workflows/glasscode-android-apk.yml) on every `v*` tag:

1. Download **`trine-v3.3.0.apk`** from the [Releases](https://github.com/lingmulongtai/trine/releases/latest) page.
2. Optionally verify integrity (`sha256sum -c SHA256SUMS.txt`) and install on Android 8.0+ (API 26+).
3. Future updates arrive automatically inside the app with SHA-256 verification.

> **Note:** On **Android 13+ (API 33+)**, native Jetpack Compose AGSL `RuntimeShader` refraction runs with full hardware optics. Older Android versions gracefully fall back to translucent backdrop blur.

### iOS & iPadOS (TestFlight)

Signed iOS / iPadOS archives are built and uploaded automatically to TestFlight via [`.github/workflows/glasscode-ios-testflight.yml`](.github/workflows/glasscode-ios-testflight.yml) on every `v*` tag (Xcode 26).

### Build Locally

Requires **Node.js 22+**, **Java 21 (JDK 21)**, and **Android SDK** (or **Xcode 26** on macOS for iOS).

```bash
# 1. Install workspace dependencies
pnpm install

# 2. Generate Expo Android native project & bundle
cd apps/mobile
APP_VARIANT=production npx expo prebuild --platform android --clean

# 3. Assemble release APK
cd android
./gradlew assembleRelease --no-daemon --max-workers=2
```

<details>
<summary><strong>CI Secrets for Self-Hosted Forks</strong></summary>

| Secret Name                 | Purpose                                   |
| --------------------------- | ----------------------------------------- |
| `ANDROID_KEYSTORE_BASE64`   | Base64-encoded JKS/PKCS12 upload keystore |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password                         |
| `ANDROID_KEY_ALIAS`         | Key alias inside the keystore             |
| `ANDROID_KEY_PASSWORD`      | Key password                              |

If omitted, the Android workflow falls back to debug signing so CI builds still produce installable APKs.

</details>

---

## License & Attribution

- Upstream **T3 Code** license: [LICENSE](./LICENSE) · Trademark policy: [TRADEMARK.md](./TRADEMARK.md)
- Built with inspiration and open-source components from **T3 Code**, **CodexBar-android**, **LiquidGlass-Android-Kit**, **ASCII Animals**, and Expo / React Native.
