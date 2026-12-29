<div align="center">
  <img src="./apps/mobile/assets/glasscode-icon-prod.png" width="112" height="112" alt="GlassCode icon" />
  <h1>GlassCode</h1>
  <p><strong>Your coding agents, behind real Liquid Glass.</strong></p>
  <p>
    An unofficial Android fork of <a href="https://github.com/pingdotgg/t3code">T3 Code</a> with a native AGSL Liquid Glass UI, a built-in GitHub dashboard, a live PC system monitor, tablet split view, and signed APK releases.
  </p>
  <p>
    <a href="https://github.com/lingmulongtai/GlassCode/releases/latest"><img src="https://img.shields.io/github/v/release/lingmulongtai/GlassCode?style=for-the-badge&amp;label=APK&amp;color=6E9BFF" alt="Latest APK release" /></a>
    <a href="https://github.com/lingmulongtai/GlassCode/releases"><img src="https://img.shields.io/github/downloads/lingmulongtai/GlassCode/total?style=for-the-badge&amp;color=2F6BFF" alt="Total downloads" /></a>
    <img src="https://img.shields.io/badge/Android-8.0%2B%20%C2%B7%20AGSL%2013%2B-3DDC84?style=for-the-badge&amp;logo=android&amp;logoColor=white" alt="Android 8.0+, AGSL refraction on Android 13+" />
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-lightgrey?style=for-the-badge" alt="MIT license" /></a>
  </p>
  <p>
    <a href="https://github.com/lingmulongtai/GlassCode/releases">Download Latest APK (v2.4.87)</a>
    ·
    <a href="#see-it-move">Demos</a>
    ·
    <a href="#original-t3-code-vs-glasscode-dark-liquid-glass">UI Comparison</a>
    ·
    <a href="#glasscode-exclusive-features">Exclusive Features</a>
    ·
    <a href="#ux-improvements--bug-fixes">Fixes</a>
    ·
    <a href="#install--build-android-apk">Build Guide</a>
  </p>
</div>

## See It Move

Unedited screen recordings of the release build on an Android 15 emulator.

<table>
  <tr>
    <td align="center" width="33%">
      <img src="./docs/readme/demo-ascii-glass.webp" width="250" alt="Liquid Glass cards and tab bar refracting the animated ASCII Animals background" /><br />
      <strong>Glass over ASCII Animals</strong><br />
      <sub>Cards, header and tab bar refract the live animated scene frame by frame</sub>
    </td>
    <td align="center" width="33%">
      <img src="./docs/readme/demo-glass-tuning.webp" width="250" alt="Dev glass tuning sliders changing frost, bend and dispersion live" /><br />
      <strong>Live glass tuning</strong><br />
      <sub>Frost, bend, dispersion and more reshape the AGSL lens as you drag</sub>
    </td>
    <td align="center" width="33%">
      <img src="./docs/readme/demo-tab-bar.webp" width="250" alt="Floating Liquid Glass tab bar switching tabs over the daily wallpaper" /><br />
      <strong>Floating glass tab bar</strong><br />
      <sub>Daily Unsplash wallpaper under a sliding lens pill and frosted cards</sub>
    </td>
  </tr>
</table>

---

> [!IMPORTANT]
> **Unofficial Fork Notice ([TRADEMARK.md](./TRADEMARK.md))**
>
> **GlassCode** is an independent, unofficial community fork of **T3 Code** (`pingdotgg/t3code`) and is **not affiliated with, endorsed by, or sponsored by Ping Labs / T3 Tools**.
> In accordance with [TRADEMARK.md](./TRADEMARK.md), GlassCode uses distinct branding, application package IDs (`com.lingmulongtai.glasscode`), and the name **GlassCode** to avoid any brand confusion with upstream T3 Code releases. All original upstream copyright and license notices remain intact.

---

## What Makes GlassCode Different

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>Native AGSL Liquid Glass</h3>
      A Kotlin <code>RuntimeShader</code> lens ported from <a href="https://github.com/lingmulongtai/CodexBar-android">CodexBar-android</a> refracts the real backdrop behind headers, cards, the floating tab bar, switches, sliders and segmented controls, with per-surface tuning in <strong>Dev glass tuning</strong>.
    </td>
    <td width="50%" valign="top">
      <h3>Live Backgrounds</h3>
      Daily Unsplash wallpapers, or the open-source <strong>ASCII Animals</strong> scene animated behind the glass. Glass keeps refracting either one in real time.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Zero-Auth GitHub Dashboard</h3>
      Profile, commit counts, contribution calendar and pinned repositories through your paired T3 server's GitHub session, switchable between <code>GitHub</code>, <code>Pull requests</code> and <code>Issues</code> from the header.
    </td>
    <td width="50%" valign="top">
      <h3>Usage &amp; Live System Monitor</h3>
      Cost, tokens and limits with an <code>All</code> time window, plus a <strong>System</strong> tab streaming CPU per core, memory, GPU, disks, network, top processes and battery from the connected Windows PC or Mac, with a few minutes of history the computer keeps recording.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Tablet Split View</h3>
      The wallpaper flows across both panes without seams, and the sidebar and floating tab bar can sit on the <code>Left</code> or <code>Right</code>.
    </td>
    <td width="50%" valign="top">
      <h3>Signed APK Releases</h3>
      Every <code>v*</code> tag builds a signed APK with checksums, and the app can update itself from GitHub Releases.
    </td>
  </tr>
</table>

---

## Original T3 Code vs. GlassCode (Dark Liquid Glass)

Side-by-side comparison captured across the same connected showcase environments (`Moonbase Terminal`, `Suspense Station`, `Kernel Cabin`), highlighting GlassCode's Dark Liquid Glass redesign with daily Unsplash wallpapers, pure `#FFFFFF` / `#000000` ink contrast, stationary frosted headers, and bottom-to-top alpha fade gradients.

<table>
  <thead>
    <tr>
      <th width="16%">Screen</th>
      <th width="42%">Original T3 Code</th>
      <th width="42%">GlassCode (Dark Liquid Glass)</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td>
        <strong>Threads / Chats</strong><br />
        <sub>Connected multi-environment workspace cards, live agent state pills, and floating 4-tab Liquid Glass bar</sub>
      </td>
      <td align="center">
        <img src="./docs/readme/original-threads.webp" width="240" alt="Original T3 Code threads screen" />
      </td>
      <td align="center">
        <img src="./docs/readme/glasscode-threads.webp" width="240" alt="GlassCode Dark Liquid Glass chats screen" />
      </td>
    </tr>
    <tr>
      <td>
        <strong>Thread &amp; Composer</strong><br />
        <sub>Stationary glass header buttons with bottom-to-top 0% alpha composer fade over full-bleed wallpaper</sub>
      </td>
      <td align="center">
        <img src="./docs/readme/original-thread.webp" width="240" alt="Original T3 Code thread screen" />
      </td>
      <td align="center">
        <img src="./docs/readme/glasscode-thread.webp" width="240" alt="GlassCode thread screen with fade composer" />
      </td>
    </tr>
    <tr>
      <td>
        <strong>Review Changes</strong><br />
        <sub>Unified dark diff viewer with stationary glass header and zero dark scrim seam</sub>
      </td>
      <td align="center">
        <img src="./docs/readme/original-review.webp" width="240" alt="Original T3 Code review screen" />
      </td>
      <td align="center">
        <img src="./docs/readme/glasscode-review.webp" width="240" alt="GlassCode dark review changes screen" />
      </td>
    </tr>
    <tr>
      <td>
        <strong>Environments</strong><br />
        <sub>Direct, Tailscale, and T3 Connect environments styled on frosted glass cards</sub>
      </td>
      <td align="center">
        <img src="./docs/readme/original-environments.webp" width="240" alt="Original T3 Code environments screen" />
      </td>
      <td align="center">
        <img src="./docs/readme/glasscode-environments.webp" width="240" alt="GlassCode connected environments screen" />
      </td>
    </tr>
    <tr>
      <td>
        <strong>Remote Terminal</strong><br />
        <sub>Interactive remote PTY with frosted glass action buttons and high-contrast output</sub>
      </td>
      <td align="center">
        <img src="./docs/readme/original-terminal.webp" width="240" alt="Original T3 Code terminal screen" />
      </td>
      <td align="center">
        <img src="./docs/readme/glasscode-terminal.webp" width="240" alt="GlassCode remote terminal screen" />
      </td>
    </tr>
  </tbody>
</table>

---

## Android Tablet Split-View Overhaul

GlassCode refines landscape tablet layouts so the fullscreen wallpaper flows seamlessly across both panes without leftover opaque boxes or harsh header seams, pairing compact grouped list items with a configurable `Left` or `Right` navigation and sidebar placement (`Settings -> General`).

<div align="center">
  <img src="./docs/readme/glasscode-tablet-thread.webp" width="760" alt="GlassCode Android tablet split-view layout in Dark Liquid Glass" />
</div>

---

## GlassCode-Exclusive Features

<table>
  <thead>
    <tr>
      <th width="33%" align="center">GitHub Dashboard (CodexBar Port)</th>
      <th width="33%" align="center">All-Time Usage &amp; Native Segments</th>
      <th width="33%" align="center">Settings &amp; Tablet Customization</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="center" valign="top">
        <img src="./docs/readme/glasscode-github.webp" width="220" alt="GlassCode GitHub Dashboard screen" /><br />
        <sub>Integrated <a href="https://github.com/lingmulongtai/CodexBar-android">CodexBar-android</a> GitHub view reusing your connected T3 Server credentials with header switching (<code>GitHub</code> / <code>Pull requests</code> / <code>Issues</code>)</sub>
      </td>
      <td align="center" valign="top">
        <img src="./docs/readme/glasscode-usage.webp" width="220" alt="GlassCode Usage All-time window screen" /><br />
        <sub>Added an <code>All</code> lifetime window alongside <code>24h / 7d / 30d / 90d</code> inside Jetpack Compose Liquid Glass segmented controls</sub>
      </td>
      <td align="center" valign="top">
        <img src="./docs/readme/glasscode-settings.webp" width="220" alt="GlassCode Settings screen with wallpaper and glass tuning" /><br />
        <img src="./docs/readme/glasscode-settings-general.webp" width="220" alt="GlassCode General settings with Default GitHub tab and Tablet Left/Right toggle" /><br />
        <sub>Daily Unsplash wallpapers, <code>Dev glass tuning</code>, <code>Default GitHub tab</code> preference, and <code>Left / Right</code> tablet sidebar placement</sub>
      </td>
    </tr>
  </tbody>
</table>

---

## UX Improvements & Bug Fixes

- **WhatsApp-Style Composer Link Preview, Compact Above-Message Cards & Dead-Center Video Controls (`v2.4.87`)**: Adds a live WhatsApp-style horizontal link preview banner inside the top of the composer pill when typing or pasting URLs (with video play overlay, 3-line summary, and 1-tap dismiss); shrinks website and YouTube cards into compact horizontal previews, tightens X/Instagram card proportions, and places previews **above** message text (embedded inside the top of the user's colored bubble vs left-aligned Liquid Glass for AI replies so sender ownership is unmistakable); and fixes Android video transport orbs jumping off-center when playback starts.
- **Rich Link Embed Previews & Overhauled Cinema Video Player (`v2.4.86`)**: Renders Liquid Glass link preview cards inside chat for **X (Twitter)** (expandable posts, 1-4 photo gallery lightbox, direct in-app video/GIF playback, quote tweets, and metrics), **Instagram** (magenta avatar ring, reels/posts/profiles, carousel photos and in-app video playback), **YouTube**, and general OpenGraph websites; overhauls the mobile video player with open cinema gradients, press-and-hold **2x speed boost**, double-tap **+/-10s** stacking seek, morphing tactile scrubber with vertical **0.5x / 0.25x fine scrubbing**, 1-tap **speed picker tray**, **loop** toggle, **pinch-to-fill** (`contain` / `cover`), and smooth **swipe-down-to-dismiss**.
- **Front-Facing Device Portraits, Android Image Swipe Flash Fix & Bilingual Release Notes (`v2.4.85`)**: Replaces flat Machine tile SVGs with crisp 0-degree front-elevation transparent studio product photos (including **MacBook Pro**, **Mac mini**, **ASUS ProArt P16**, **Galaxy S25 Ultra**, and **Galaxy Tab S11 Ultra**) with `expo-device` and Windows SMBIOS chassis detection; fixes Android image viewer swipe flashes back to chat by invalidating `T3GlassBackdropScopeView` on display-list discard; and adds automatic Japanese / English release notes matching the app language setting across bundled and GitHub Releases changelogs.
- **Team Mode & Agent Board on Official T3 Code Servers (`v2.4.84`)**: Automatically falls back to client-side orchestration over standard Orchestration V2 RPCs (`launchThread`, `dispatchCommand`, `getThreadProjection`, `run.interrupt`) whenever a connected server does not expose `agentBoard.command`, with local persistence on mobile (`expo-file-system`) and web (`localStorage`), safe restart recovery, Hermes-safe title truncation, start-snapshot race protection, and Web Agent Board `archivedAt: null` project visibility fix.
- **Android Thread Handoff Crash Fix & Liquid Glass RenderNode Cycle Protection (`v2.4.83`)**: Fixes a reliable Android `RenderThread` stack-overflow crash when moving a thread to another machine without selecting a destination project folder (opening the clone/new-folder confirmation screen) by tightening draw-order checks for transitioning screens and enforcing acyclic `RenderNode` backdrop graphs across `T3GlassBackdropRegistry`, `T3GlassBackdropScopeView`, `T3GlassSurfaceView`, and `ComposeGlassSurface`.
- **In-Thread Team Mode, Liquid Glass Machines Tab, Instant In-App GitHub Repo Viewer & Mobile UX Fixes (`v2.4.82`)**: Adds a 1-tap **Team mode** toggle directly in **New chat** and inside any chat's composer toolbar so multiple agents collaborate and review live inside the main conversation thread without slash commands; introduces Orbit-style Liquid Glass **Machines** tiles, route switcher, shared **Machines** tab, and **Overnight build** presets; persists the **GitHub** dashboard cache for instant loads and opens pinned/listed repositories inside a full in-app detail viewer (Overview, README, Code browser, Commits, PRs & Issues, and 1-tap New chat); improves dark-mode contrast and unanswered-question navigation (`Answer N more`) with accidental-stop confirmation on **PendingUserInputCard**; and fixes Android `ActivityPillCat` horizontal drift.
- **Agent Board (`v2.4.81`)**: Pair the mobile app with the matching GlassCode server to run a team of agents with per-seat models and effort, one writer, independent review threads, shared token budgets and a deadline. On-device boards support discussion. See [Agent Board](docs/user/agent-board.md).
- **Mobile Host 3-Tier Power Modes, Quiet Android Notifications, Environments/Projects/Shared Memory, Reorganized Settings, and Flicker-Free Search (`v2.4.80`)**: Adds selectable **Always on**, **Balanced**, and **Foreground** power modes in **Settings -> This device** controlling background LAN hosting, remote System Monitor streaming, and Android Foreground Service behavior (with a silent `IMPORTANCE_MIN` channel, a **Running notification** toggle, a 1-tap Android notification channel shortcut, race-free FGS lifecycle locking, and serialized pause/resume); exposes mobile devices directly in **New chat -> Environment**, **Temporary chat**, and **`+` Add project** (**New project** / **Local folder**) via `/device/scratch` and `/device/projects` with startup loopback catalog auto-heal, 1-tap **Start chatting**, unified **Custom instructions**, **Shared memory** (up to 50 entries with automatic `memory_save` / `memory_delete` tools and non-tool-model fallback), seamless mid-thread cross-provider switching, and standalone phone-only **Local projects** across all 11 locales; reorganizes Settings into 6 clearly labeled groups with subtitles and full **This device** search indexing; and eliminates Android search header flickering (decoupling `swipeGestureEnabled` from `WorkspaceTabPanes` layout and removing per-keystroke backdrop repulsing) and stuck soft keyboards when closing, cancelling, or returning to search across Chats, Settings, PRs, Issues, Archive, Files, and Process lists.
- **On-Device AI Subscription Login, Cross-Device Mobile System Monitor & Unified "This device" (`v2.4.79`)**: Connects ChatGPT Plus/Pro (OpenAI Codex Device Code), Claude Pro/Max (PKCE), GitHub Copilot (Device Code with live model catalog, policy auto-enable, and automatic Messages/Responses/Chat endpoint routing), SuperGrok / X Premium (xAI), Kimi Code (with multi-turn reasoning preservation), and OpenRouter (PKCE) subscriptions directly on Android and iOS without a PC alongside encrypted SecureStore API keys and strict OAuth/API-key base URL isolation; streams live CPU, RAM, storage, network, battery, temperature, and persisted device history from Android and iOS devices over the virtual System Monitor terminal and `server.getHostResources` so Macs, Windows PCs, Web, iPads, and other phones can monitor them in **Usage -> System** and the chat header performance popover; and unifies **This device** with the local mobile host environment to eliminate duplicate entries across **Usage -> System**, the performance popover, and **Settings -> Voice -> Transcribe on**.
- **Hermes CSPRNG Startup Crash Hotfix & Launch Error Recovery (`v2.4.78`)**: Fixes the immediate Android and iOS Hermes launch crash introduced in `v2.4.77` by routing Mobile Host CSPRNG calls through `expo-crypto`'s native JSI `ExpoCrypto.getRandomValues` (`SecureRandom` / `SecRandomCopyBytes`), adds a pure-JS UTF-8 fallback for QR encoding, wraps `installMobileHostRuntime()` in a non-fatal guard, and adds a splash-dismissing startup error view in `apps/mobile/index.ts`.
- **Mobile Devices as Full Environments, Root-Free Android Phone Automation, LAN/Tailscale QR Host & PR ASCII Fix (`v2.4.77`)**: Turns Android phones/tablets and iOS devices into first-class T3 Code environments (`phone`/`tablet` icons across mobile, web, and desktop) with an embedded on-device T3 protocol engine, encrypted SecureStore Direct-API streaming (Google Gemini, OpenAI, Anthropic, OpenRouter, and Custom OpenAI-compatible endpoints) requiring zero PC, a native Android `AccessibilityService` exposing 12 phone-control tools (UI tree reading with password redaction, Android 11+ screenshots, gestures, node clicks, text entry, app launch, and safe URL opening) guarded by `Smart` / `Always ask` / `Auto` approval cards, an Android Foreground Service LAN/Tailscale HTTP+WebSocket host server with ISO SVG QR pairing so Macs, Windows PCs, iPads, and other phones can connect remotely, full 11-locale translations, and a fix keeping ASCII Animals live behind translucent Pull Request, Files, Actions Run, and Media Gallery Liquid Glass screens.
- **Android Pasted-Key Crash Fix, Voice Hold Hygiene, Remaining Liquid Glass Parity & Full Animation Speed (`v2.4.76`)**: Fixes an Android runtime crash when pasting API keys or tokens into the composer (`useSecurePastedKeys` handling of synchronous `Dialog.confirm`), releases overwritten or resumed detached voice attachment holds cleanly, fixes Windows PowerShell 5.1 quoting for Codex MCP discovery in mobile AI prompt-suggestion fallback, displays the terminal permission hint in Web Usage System Monitor, converts `UsageModelPricesSheet`, `ReviewCommentComposerSheet`, `PullRequestTimeline`, and the unavailable `BrowserPreviewRouteScreen` view to Liquid Glass, and completes GlassCode **Animation speed** coverage across voice dictation pills, floating controls, approval cards, media viewers, welcome screens, and rolling numbers.
- **Post-`v0.1.18` Upstream Sync, Voice/Secret Attachment Safety, Real AI Suggestion Hardening, Copilot Quotas, Full Android Icons & App-Wide Animation Speed (`v2.4.75`)**: Pulls 31 additional upstream fixes through `ce5fb0428f` (Antigravity compaction prompt retention, ACP idle completion, host-clock timers, draft attachment restoration); protects detached voice snapshot attachments from upload cancellation or file deletion during transcription, blocks background sends during `/secret` or pasted-key prompts, preserves failed Raw Audio Retry UI, and removes stale New Chat send closures; hardens mobile Client-side AI prompt-suggestion fallback (works on stock servers without permanent error caching, disables heavy user MCP servers during CLI runs, tracks steered/rolled-back runs, and retries when drafts clear) and server-side Claude non-`auto` fallback plus 0x Automatic Copilot selection; fixes Copilot request-quota estimation and `overageAllowed` styling, gates System Monitor on terminal scope without infinite reconnects, hardens PC cleanup offline/model/unmount checks, skips `localCommand` turns and normalizes Copilot Claude IDs in Thread Usage; completes all 20 missing Android SF Symbols (with regression test), fixes iOS 26+ sheet double-glass haze, eliminates remaining opaque surfaces over Liquid Glass, and wires GlassCode's **Animation speed** setting across Android sheets, popovers, composer, toasts, headers, segmented controls, and disclosure transitions.
- **ASCII Animals Liquid Glass Fix, Upstream `v0.1.18+` Sync (GitHub Copilot, Wrapped 2026, On-Demand MCP, `/secret`), Liquid Glass Sheet Parity & Android Keyboard Fixes (`v2.4.74`)**: Fixes intermittent Android Liquid Glass breakage under ASCII Animals by preserving opaque content-lens backing and stronger fallback opacities during WebView blur fallbacks, detaching off-screen Android HTML WebViews so live blur resumes cleanly, and pausing ASCII Animals behind full-screen **Wrapped** and **Welcome** routes; syncs upstream `pingdotgg/t3code` `v0.1.18+` (GitHub Copilot provider with Limits token estimates & quota notifications, Wrapped 2026 with resilient WebView recovery, redesigned on-demand MCP Tools / Providers / Access / Text Generators settings, and `/secret` pasted-key protection) while keeping sideloaded builds free of public Play Store / App Store popups; adapts newly merged Settings sheets (`SheetFormScrollView`) and model lists (`ProviderModelList`, `SettingsTextGeneratorModelsRouteScreen`) to translucent Liquid Glass surfaces; and fixes Android `<Modal>` `CommandPalette` arrow/Escape navigation, terminal `Ctrl+key` pass-through, macOS symlinked-root retention in `antigravityUsageReader`, Web `ES2024.Collection` typecheck, and iOS Swift 6 strict concurrency.
- **Antigravity Session Token Estimates, Redesigned Limits UI, Real AI Suggestions on Stock Servers, PC Cleanup Actions & Per-Thread/Project Usage (`v2.4.73`)**: Fixes missing token estimates on Antigravity `Session` (`gemini-5h`) with fractional-precision thresholds and extends weekly-exhaustion suppression to Antigravity (`3p-weekly` → `3p-5h`, `gemini-weekly` → `gemini-5h`), caps session estimates by remaining weekly capacity, and upgrades mobile & web **Usage → Limits** cards and detail views with bold tabular typography, window/lightning icons, parenthesized basis-model tags, KPI tiles, and model-share chips; restores real AI next-prompt suggestions against official T3 Code servers via a 1-tap **Use recommended fast model** action plus a toggleable **Client-side AI fallback**; adds **PC cleanup** (**Free memory** / **Free storage**) agent actions for connected macOS and Windows PCs in **Usage → System**; and adds a **Usage** sheet in the thread title menu plus a long-press **Project** management & usage sheet on project folder headers.
- **2-Row Composer, Unified Glass Popovers, Queued Voice & Raw Audio Auto-Send, Limits Token Estimates & Persistent Device Monitor (`v2.4.72`)**: Moves the mobile composer toolbar to a spacious 2-row layout with a compact Liquid Glass **Permissions** popover, unified translucent glass popovers across `+` / Models / Permissions / Actions with outside-tap dismiss and mutual exclusion, a darker model-picker backdrop, automatic semantic icons/colors for Actions & Skills, and aligned Android Chats-list Liquid Glass during stack transitions; queues in-flight voice transcription/cleanup sends with attachments and adds both **Finish (`✓`)** and **Finish & Send (`➤`)** to the Raw Audio floating pill for off-screen auto-send; displays reverse-calculated **estimated remaining tokens** with historical-window calibration on mobile and web **Usage → Limits**; and upgrades **Usage → System → This device** with on-disk persistent + Android background (`JobScheduler`) history, a `15 m` range, live CPU/GPU/chassis/battery temperature graphs, thermal headroom, richer SoC/battery/Wi-Fi telemetry, and enhanced Android memory cleanup with a **System settings** shortcut.
- **Antigravity Composer Redesign, Real AI Suggestions, Independent Animation Speed, Client Device Monitor & Seamless Splash (`v2.4.71`)**: Replaces the floating Antigravity chip bar with a compact **Permissions** shield button (opening a Liquid Glass Permissions sheet) and a one-tap **Commands & skills** button right beside it, adds **Browser / Mentions / Actions** to the `+` menu, and redesigns `/` into **Actions** & **Skills** icon-tile sections; fixes Antigravity next-prompt suggestions on `auto` language with automatic server text-gen fallback and removes canned static mobile fallbacks; adds an in-app **Animation speed** control (`0.25×`–`3.0×`) in **Settings → Appearance** compensating for Android Developer Options' global animator duration scale; adds **This device** live system monitoring plus one-tap **Free memory** cache/heap trim in **Usage → System**; and removes static native app-icon flashes on Android 12+ and iOS launches.
- **Cross-Platform Keyboard Typing Performance Overhaul (Android, iOS, Web & Desktop) (`v2.4.68`)**: Eliminates intermittent heavy typing lag in both New Chat and active threads across every platform — pauses 31 fps effort composer glow animations while typing so Android Liquid Glass backdrops stay quiet on top-effort / Fast / Ultracode models, reuses inline `ComposerChipSpan` spans and native-echo payloads across Android & iOS, protects active iOS IME composition and deduplicates TextKit sizing, isolates `NewTaskFlowProvider`, hidden sidebar drawers, model reconciliation, and shell/popover state from per-keystroke text updates on mobile, and eliminates per-keystroke WASM math parses, synchronous layout thrashing, Shiki decoration rebuilds, IME autocomplete spam, draft-store churn, and redundant Electron menu-shortcut calls on Web & Desktop.
- **Antigravity Native Ergonomics (`Auto` Mode, Artifacts, Overview, Live Swarm, `/goal` Banner, Before/After Compare) & Minimal Chat Footer Bar (`v2.4.66`)**: Brings Antigravity quick-action command chips (`/goal`, `/boost`, `/plan`, `/grill-me`, `/browser`, `/swarm`, `/compact`), a prominent 1-tap sandboxed **Auto** permission preset toggle, and passive `/browser` & Chrome DevTools readiness diagnostics to mobile; exposes Antigravity session brain artifacts (`implementation_plan.md`, `walkthrough.md`, diagrams, reports) in a dedicated Liquid Glass **Artifacts** sheet with a sticky **Proceed / Request changes** bar (also added to `ProposedPlanCard`) and a single-tap **Thread Overview** sheet; evolves **Background work** into a live Swarm / Subagent worker board with live status, model, and clickable touched-file chips alongside a persistent `/goal` stop banner and draggable **Before / After** screenshot comparison with 1-tap live preview links in **Media, links & docs**; and redesigns the assistant message footer into a clean borderless icon bar (`Copy`, `Share`, `Read aloud`, `⋯` menu with timestamp and **Branch in new chat**).
- **Major Battery Life & Chat Performance Overhaul Across Android, iPhone & iPad (`v2.4.65`)**: Cuts idle battery drain to 0 fps on open chats by settling top-effort `EnergyGlow` shaders to a static aura at rest, replacing 120 Hz `Choreographer` busy-spins with delayed wakes, relaxing mobile WebSocket pings (`10s → 35s`) so cellular modems drop to RRC Idle while reading, pausing background route probes, query polling, terminal cursor blinks, and `SystemMonitor` streams (8 s linger), capping iOS screen-lock grace tasks at 15 s, and eliminating `checkedAt`-driven notification/widget bridge storms and unneeded iOS widget subscriptions; eliminates chat-specific jank by restoring `ThreadFeed` React Compiler memoization, disabling `ReadAloudMarkdownText` double-renders when Read Aloud is off or streaming, wiring native Markdown `streaming` mode with a bounded 96-entry prep LRU cache and 35 ms long-stream throttling, coalescing and budgeting giant `diff`/code/JSON tool outputs and command tails, fixing subagent `threadAtom` streaming leaks, isolating `ThreadMediaVisibility` observers without remounting rows, deduplicating scroll `onIsAtEndChange` JSI calls, replacing scrolling `ProposedPlanCard` live glass and collapsed `LinearTransition`s, and moving `EffortStepBar` loops to native-driver `RN Animated`; speeds up Android Liquid Glass with a bit-identical 1-tap interior AGSL fast-path, off-screen `T3GlassSurfaceView` culling, pruned `OnPreDrawListener` registrations, allocation-free `GlassTuning` / 2-scope lookups, and nested glass respect on `Button.android`; and polishes iOS/iPad GPU efficiency by capping ASCII Animals to 1 active `WKWebView`, collapsing double-blur iOS popovers into a single frosted `BlurView`, lightening unselected iPad sidebar cards, and gating hidden workspace/GitHub/PR/Issue/Workflow/Usage subscriptions without swipe-back flashes.
- **Faster Cold-Cache Photo Chats, Butter-Smooth Gallery Boundaries, Android Liquid Glass Video HUD & Instant "What's New" (`v2.4.64`)**: Eliminates cold-cache lag on photo-heavy threads by streaming true PNG alpha inspection (`node:zlib`) so opaque RGBA AI-generated PNGs encode as compact ~50 KB JPEGs (~15× smaller than lossless PNGs, with a hidden Windows PowerShell `System.Drawing` + EXIF-aware fallback when `ffmpeg` is absent), routing non-standalone Markdown images (lists, tables, linked & consecutive images) through the image proxy, promoting soft-break image paragraphs, passing `storedSize` + `360px` buckets to 2-up `viewed-images` tiles, skipping redundant `onLayout` re-renders and Android `childCount` rescans, and batching `assets.createUrls` into a single coalesced WebSocket RPC; eliminates top-and-bottom scroll lag in **Media, links & docs** by removing scrolling live AGSL FBOs from the header/footer, adding an off-screen viewport cull to Android's `ComposeGlassSurface.kt`, enabling `LegendList` `recycleItems` with zero-flash `transition={0}` remounts and virtualized `Docs`/`Links` rows, overlaying the Android tablet gallery `<AppBar>` cleanly, and fixing iOS boundary inset jitter; replaces Android's stock ExoPlayer video controls across chats, fullscreen previews, files, PRs, and embedded PPTX slides with a custom **Liquid Glass Video Player HUD** (adaptive non-overlapping floating glass transport orbs, lifted tactile scrubber with live time preview, speed & mute pills, double-tap seek, and edge-to-edge fullscreen modal); and bundles each version's real changelog directly inside the app so "What's new" opens right on first launch with zero GitHub network delay while keeping GitHub Releases synced automatically from the same source.
- **Unified Tablet Split-View Backdrop, Accurate Waiting Notifications, In-Chat Waiting & Stop Bar, Hold-Slide System Monitor Rail & Directional Rolling Numbers (`v2.4.63`)**: Eliminates the harsh sidebar-to-chat brightness cliff and 24dp glowing edge-fade halo across Android tablets and iPad split-view by removing the split-edge gradient ramp in `ChatPaneVeil`, harmonizing pinned sidebar / empty-detail (`Select a thread`, GitHub, Usage, Settings) / active chat veil levels (`0.56 → 0.60 → 0.66` dark; `0.68 → 0.72 → 0.78` light) with strict 1× native backdrop veiling (including `veilColor=0` reset on mode transitions and medium-width Android Settings overlays), while preserving full-bleed wallpapers on single-column phones; fixes false "Thread completed" alerts while waiting on subagents, remote delegated children (`waiting_for_children`), background tasks/monitors, or thread-bound one-shot `schedule_task` timers across server push (`AgentAwarenessRelay`), shared awareness projection, and mobile local notifications (with a 5-second confirmation gate, on-screen suppression, and startup preference-load guard); adds a persistent Liquid Glass in-chat waiting status pill and one-tap **Stop** bar inside open chats across Android, iPhone, and iPad (showing live subagent/background/remote/timer wait state, elapsed time, details sheet with Stop action, and 1-tap timer cancellation, translated across all 11 locales); upgrades **Usage → System → Performance** on tablets with a tactile hold-and-slide Liquid Glass vertical device rail (`SystemMonitorDeviceRail` with spring-lifted glass selection pill, gliding accent bar, haptic ticks, live sparklines, and parent-scroll locking), replaces boxy Windows-style `Overview / Logical` and `60 s / 3 min` buttons with rounded Liquid Glass `SegmentedControl` pills, and fixes narrow split-pane metric column overlap; and introduces reusable zero-idle-cost directional `RollingNumber` / `RollingText` animations (up on increase, down on decrease, tabular-nums) across System Monitor, `MachinePerformancePopover`, Usage Cost/Tokens/Limits, and GitHub KPIs, paired with smooth left-to-right progress bar growth animations on **Usage → Limits** (`AccountSegment` & `WindowRow`) and System Monitor meters.
- **Lightweight Image Proxy Thumbnails for Heavy Media Threads & iPhone-PiP Safe Bounds for Voice Dictation and PiP Viewers (`v2.4.62`)**: Eliminates severe intermittent lag when opening image-heavy threads (such as 70+ local AI-generated PNGs in Temporary Chats) across Android, iPhone, and iPad by adding a disk-cached server-side image proxy (`?proxy=1&w=360|720|1200`, preserving PNG alpha while compressing opaque PNGs to lightweight JPEGs with transparent original fallback) paired with full-resolution loading on tap/save/share, iOS/iPadOS `expo-image` `enforceEarlyResizing` + `recyclingKey` (preventing full-res RGBA decode spikes and main-thread redraws even against older servers), 30-minute revision-scoped URL bucketing, `MESSAGE_MEDIA_SIZES_MAX = 128`, higher URL mint concurrency, same-origin WS reconnect URL reuse, read-only tool mutation filtering, 1-shot expired-URL recovery, eliminating dual `EnrichedMarkdownText` image resolution, 2-column virtualized `viewed-images` chunking, static loading placeholders (stopping Android `T3GlassBackdropScopeView` spinner repaints), compact `ZoomableImagePressable` shared values, and memoized full-thread gallery extraction; and introduces a shared live chrome clearance registry (`16dp/pt` breathing margin) so the floating voice dictation popup (`GlobalVoiceInputControl`, now with vertical bar dragging, hyperbolic rubber-band resistance, and smooth iPhone-PiP spring push-back without blocking transcript scrolling) and all PiP viewers (`ThreadDeviceFloat`, `ThreadDesktopFloat`, and newly draggable 4-corner-snapping `ThreadBrowserFloat`) never overlap bottom tab bars, floating New Thread buttons, thread composers, Scroll-to-End buttons, top glass headers, or tablet split-view sidebars/inspectors at any size.
- **Interactive PPTX Slide Stage, Persistent Preview Cache, Fast Image Swiping, Multi-Window Liquid Glass Fix, Smoother Chat/Reconnect & Usage Model Pricing (`v2.4.61`)**: Replaces the raw-text `.pptx` preview with a true coordinate-based **PPTX Slide Stage** across Android, iPhone, and iPad (exact EMU slide canvas, themes, gradients, SVG shapes, positioned tables, native streaming Kotlin/Swift archive extractors, lazy-extracted playable inline embedded videos/audio, Reanimated `<p:transition>` slide transitions, `<p:timing>` click-step build animations, tap-to-advance/back, horizontal swipe, pinch-zoom, slide grid, and speaker notes); adds a persistent 512 MB LRU in-app file cache with server `fileRevision` invalidation so reopened decks/PDFs load instantaneously, paired with a top-level **Settings → Storage & cache** screen to inspect and clear cached files, images, or environment caches; speeds up image loading and horizontal swiping across Android (`expo-image`, zero header/image remounts, paused backdrop during swipes), iOS (`SDImageCache` reuse, recycled pages, windowed downloads), and `Media, links & docs` (`LegendList` virtualization), while unifying **chronological full-thread swiping** (left = older, right = newer/latest) from any tapped image in Chat or Gallery; fixes Android Freeform / Split-Screen multi-window Liquid Glass coordinate offsets via direct window-space parent-chain matrices; reduces chat open/close jank and speeds up PC connection failover and wake recovery; and resolves Usage `Unpriced` Antigravity model variants (`1530/1534/1535`, `-xhigh`/`-c`/`-tiered-high` suffixes) alongside a mobile **Usage → Model prices** sheet with 1-tap smart suggestions (including realistic API-equivalent estimates for local `muse-glimmer-1.5-30b`).
- **Media Gallery Multi-Select, Batch Background Downloads & True Reverse-Chronological Ordering (`v2.4.60`)**: Adds full multi-select mode across **Media**, **Docs**, and **Links** in `Media, links & docs` on Android, iPhone, and iPad — entered via the header `Select` pill or long-press context menu, with section-level quick select, instant tile/row toggles without remounting thumbnails, hardware Back / Escape exit, and a floating Liquid Glass action dock (`backdropChannel="content"` + `sampleSiblingScopes` + `tuningGroup="controls"` on Android; native Liquid Glass on iOS/iPadOS). Supports background-resilient batch saving of photos/videos to **Photos** (with single-prompt iOS authorization priming and bounded concurrency) or **Downloads** (Android), batch **Docs** downloads to Android `Downloads` or iOS/iPadOS native multi-file Share Sheet (`Save to Files` anchored from a persistent popover source), and batch **Links** copy/share — plus fixes all chronological ordering bugs so mixed-source turns, same-second ties, hidden tool calls, and timestamp-less imported items strictly follow reverse conversation order while preserving natural left-to-right order within each message.
- **Provider-Colored Limits, Real-Content Floating Glass, Multi-Suggestion Language Controls & Native Circular Iris Launch (`v2.4.59`)**: Restores per-provider and per-account accent colors in **Usage → Limits** (shifting to amber `≤30%` and rose `≤10%` only when genuinely low) with darker frosted `PaceBadge` legibility over bright wallpapers; switches prompt suggestion pills and all 6 floating composer-dock overlays (`PendingUserInputCard`, `PendingApprovalCard`, `ReadOnlyComposerBar`, `ComposerUsageLimits`, `ComposerFeedback`, `ThreadCreationFailedCard`) on Android from wallpaper-only to real live chat-content refraction (`backdropChannel="content"` + `sampleSiblingScopes` + `tuningGroup="controls"`); upgrades prompt suggestions across server, web, and mobile to optional 0–3 horizontally scrollable Liquid Glass pills with configurable **Suggestion language** (`Match conversation` / `App language` / 11 fixed languages), clear **Prompt suggestions** section discoverability in **Settings → Chat** (plus long-press on any pill to jump straight to settings), and server-synced multi-suggestion generation across Codex, Claude, ACP, Pi, and Muse; and replaces the Android SVG mask in `LaunchRevealOverlay` with a native GPU-composited circular aperture + glowing cyan/sapphire iris ring for smooth 60/120fps launch reveals.
- **iPad Liquid Glass Edition, Tactile Charts/Bento, Animated Prism Launch, Custom Thread Icons, Full-Screen Camera & Background Pre-Send (`v2.4.58`)**: Brings GlassCode Liquid Glass to iPad (4-way orientation, seamless split-view luminance, aligned 3-column inspector headers, split section sidebars for GitHub/Usage/Workflows, native spring anchored popovers, redesigned Reasoning slider, and touch-friendly next-prompt suggestions with a configurable suggestion model); upgrades Usage daily charts (dotted canvas, hatched gradient stacks, touch scrubbing with live KPI tracking, animated share bars, and urgency-tinted Limits bars with elapsed-time pace ticks), System Monitor (Bezier intersection dots + clamped glass scrub pill), GitHub Bento (hero card, real 7d/30d pace delta, interactive 12-month bars, frosted heatmap readout), agent activity (3×3 pixel-matrix avatars, collapsible tool trace waterfalls, tinted thread status pills), tactile controls (spring pan-scrubbable `SegmentedControl`, iOS send button morph, stepped glass skeletons, icon-medallion empty states), and a 3-phase Liquid Glass prism morph + circular iris launch reveal across iPhone, iPad, and Android; adds a collapsible `Pinned` section header (keeping the active thread visible on iPad), per-thread custom icons (Emoji / Lucide icons / Photos from **Rename thread**), a full-screen composer camera HUD (Close, Flash/Torch, `1×/2×/3×` zoom, Photo/Video switcher, live timer, Flip camera), high-contrast frosted `PendingUserInputCard` choice cards with inline `+` attachment, automatic keyboard dismiss & restore for attachment previews, background continuation for **Update and send**, and fixes the Android bottom-sheet 1px drag backdrop pop.
- **Framable-Style Toggleable Device Preview Bezel & Full iOS Liquid Glass Parity (`v2.4.57`)**: Adds Framable-inspired brushed metallic hardware bezels (**Black Titanium**, **Natural Titanium**, **Silver**) to live iOS Simulator and Android Emulator previews on both Android and iOS, with automatic silhouette detection (iPhone Dynamic Island / Notch / Classic, iPad, Android punch-hole / tablet), protruding hardware buttons, 1:1 touch-accurate clipped viewport, persisted 1-tap ON/OFF toggle in the viewer header and `···` menu, and zero WebView remounts; brings the iOS app to full GlassCode Liquid Glass parity (concentric display-corner curved header hiding Dynamic Island, split circular native bar buttons, full-width native tab bar with Octocat GitHub icon and floating Compose button above the dock, translucent native Liquid Glass cards across Home/GitHub/Usage/System Monitor/Settings/Thread, `ChatPaneVeil`, effort-glowing composer, and Unsplash / ASCII Animals wallpapers); and fixes the Android Device Viewer `power` icon plus an Android `GlassSurface` WebView Vulkan guard on PR artifacts.
- **Temporary Chats & WhatsApp-Style Media, Links & Docs Thread Gallery (`v2.4.56`)**: Adds **Temporary Chats** with automatic cross-platform (macOS & Windows) non-git `glasscode-temp-chats` workspace provisioning and seeded `AGENTS.md`/`CLAUDE.md`/`GEMINI.md` isolation instructions (blocking memory/skill writes and external sync while keeping your normal reply style), a default-collapsed **Temporary Chats** folder placed below active projects with multi-PC disambiguation, 1-tap **Delete temporary chat** in the active chat header plus bulk folder delete, and isolation from remembered project defaults; adds a WhatsApp-style **Media, links & docs** Liquid Glass gallery accessible from the thread header title menu with sliding `Media / Docs / Links` tabs, _Recent / Last week / Last month / Month_ grouping, multi-select source filters (**All / You / Final / Steps / Thinking**) across user messages, AI final answers/plans, intermediate steps/tools/viewed images/file changes, and reasoning, fullscreen swipeable image lightbox, video modal, native doc viewer, safe link launcher, and **Jump to message**; and fixes an Android Fabric crash when sending a new Temporary Chat draft into the live thread view.
- **Restored In-Composer Live Dictation & Reliable Unsent Attachment Previews (`v2.4.55`)**: Restores the full-width in-composer voice waveform bar, elapsed timer, real-time live partial transcription (`ComposerDictationLiveDraft`), and unmistakable Cancel (`×`) / Finish (`✓`) / Finish & Send (`➤`) dictation toolbar (preserving raw-audio saving, non-blocking background transcription/cleanup/send queue, and smooth Android exit transitions without stray icons); fixes `ComposerPopoverAnchor.android.tsx` render-loop and closing edge cases; keeps unsent image/file attachment previews (`ComposerAttachmentStrip`) consistently visible above the text input even when Android photo/file pickers blur the editor; eliminates the `preparing -> empty -> attached` flicker race and Android top-accessory zero-height clip bug; prevents DocumentPicker image cache moves from blanking preparing thumbnails; and adds candidate-URI fallback, bounded remount retry, and deterministic `ScrollView` height to `ComposerAttachmentStrip`.
- **Full Liquid Glass Restoration, Rich Project Folder Cards, Chats-Only FAB, Frosted Model Picker & Pre-Send Machine Updates (`v2.4.54`)**: Restores refracting `<GlassSurface>` cards across all Chats list rows and renders active threads inside Project Folders as full cards again (showing tappable PR badges, agents/models, subagents, branches, and environments); eliminates remaining opaque navy Android surfaces across `ThreadAgentsSheet`, `ThreadWorkspaceSheet`, `ThreadHandoffCard`, `AccountView`, `ReviewSheet`, `AddProjectScreen`, `ConnectionsNewRouteScreen`, `Notice`, `SelectionRow`, `ContentBand`, and `FormSection`; adds a dark frosted real-time AGSL blur backdrop to the Android model/agent picker (`ThreadSettingsSheet`); limits the floating New Chat FAB to the **Chats** tab on both phones and tablets; adds a pre-send update confirmation (**Update and send / Send without updating / Cancel**) for both new and existing chats when T3 Code or provider CLI updates are available on the target machine; and adds an update badge on the top-right chat header machine pill with a 1-tap **Update** button inside `MachinePerformancePopover`.
- **Upstream T3 Code v0.1.17+ Full Sync, Agent-Made Android Widgets, Mobile MCP Tools & Tailscale Auto-Prompt (`v2.4.53`)**: Syncs the full workspace with upstream `v0.1.17` / `v0.1.18-nightly` while keeping every GlassCode Liquid Glass feature intact — adding `[NBR]` wire compression, T3 Connect direct pairing, reliable cold-start Android notification thread routing, bulk thread selection, custom swipe actions, Thread Groups, `HostPressurePill`, automatic provider CLI updates, pre-restart downloads, notifications-only-when-needed filtering, per-row streaming, `/fork`, `:` local skills, queued message reordering, `ComposerCamera`, uncapped dictation with live editing and raw audio mode, Android Liquid Glass **Read Aloud**, PR Artifacts, Issues project filter, and combined Usage charts with provider filtering; ports interactive **Agent-Made Android Home Screen Widgets** (checklists, counters, gauges, quick actions, and Settings management); adds a Liquid Glass **Settings → Tools** screen for MCP Gateway OAuth sign-in, configured MCP servers, and per-agent MCP toggles; migrates all 11 locales to GT v12 catalogs; and adds Android **Tailscale VPN** detection with a non-blocking Liquid Glass banner, 1-tap **Turn on Tailscale** (3-second connect verification with Tailscale app / VPN settings fallback), instant `"network-changed"` reconnect on VPN bring-up, and **Prompt / Auto-connect / Off** controls in **Settings → Environments**.
- **Background Voice/Downloads/Updates, Live PC & Blender Viewer + Parsec Hybrid, Overhauled PiP, Multi-Environment Updates & Draft Auto-Send Fix (`v2.4.52`)**: Keeps Android voice dictation (live transcription, post-stop transcription, LLM cleanup, and sending), file downloads, GGUF speech model downloads, and APK self-updates alive across screen switches and app backgrounding via Android Foreground Services (`VoiceDictationForegroundService`, `T3BackgroundTransferService`, `GlassCodeApkDownloadService`) with HTTP Range resume; adds a real-time macOS/Windows PC screen & Blender window viewer with native OS mouse cursor (plus on-demand **Find cursor** ping), 2-finger pinch-to-zoom (`1.0×`–`4.0×`) with zoomed Trackpad edge auto-pan, OS-adaptive modifiers/shortcuts (`⌘ Cmd`/`⌥ Option`/`⌃ Ctrl`/`⇧ Shift` on macOS, `Ctrl`/`Alt`/`Shift`/`Win` on Windows), a 1-tap native Android keyboard dock supporting Japanese IME and instant shortcuts, and 1-tap **Open in Parsec** hybrid launch; overhauls PiP ergonomics with a 1-thumb inner-corner resize handle, clamped 2-finger pinch, 3-tier double-tap presets, and strict safe-area/keyboard clamping for both portrait and 16:9 landscape streams; adds an automatic Liquid Glass **Updates** card in **Settings → Environments** with 1-tap **Update all** and per-machine updates for T3 Code servers and agent CLIs; and fixes off-screen voice auto-send from new thread drafts so they create and dispatch headlessly with real outbox confirmation.
- **Large `.pptx` Support (>25 MB), Live Download Progress, Direct Android Downloads Save & Split Save/Share (`v2.4.50`)**: Replaces the 25 MB in-memory `.pptx` cap on Android with a disk-backed native `ZipFile` extractor that streams presentations to disk and extracts slide XMLs and downsampled `file://` images smoothly for large decks (25 MB–100 MB+); adds live streaming download progress (MB, percentage, Liquid Glass progress bar, and **Cancel**) across `.pptx` loading, **Open in another app**, **Save to Downloads**, and **Share** (reusing cached `.pptx` downloads instantly); saves files directly into Android's `Downloads` folder via `MediaStore.Downloads` with a top Liquid Glass **Saved to Downloads** confirmation pill; and separates **Save to Downloads** (`Save`) and **Share** buttons across the slide toolbar, **File actions** menu, attachment viewer, and fallback cards.
- **Attach Button Fix, Linked Environments Fix, Liquid Glass Files & In-App `.pptx` Viewer, and Markdown Polish (`v2.4.49`)**: Fixes the Android swipe-back `PanGesture` (`activeOffsetX`) swallowing taps on the composer `+` attachment button (and stashed device PiP tab); fixes "Enable Linked environments" lockups for older servers, `settings:write` scope gating, eager setting sync, and `ThreadHandoffSheet` state/scroll handling; removes leftover dark-navy backgrounds across **Files**, **File unavailable**, preview/loading screens, and `AppBar` with frosted Liquid Glass file rows; adds dual-mode in-app `.pptx` / Office slide preview (hosted `/office-preview.html` renderer + automatic client-side Liquid Glass slide deck viewer with embedded images, tables, speaker notes, and one-tap **Open** / **Share**); fixes CJK bold edge cases after URLs and `$HOME`/`$PATH` env vars; and restores translucent hairline pill backgrounds on inline code.
- **PC Performance Popover, Async Voice, Instant Cache, Tablet Glass Controls, Expanded Fonts & Offline Settle (`v2.4.48`)**: Adds a Windows Task Manager-style Liquid Glass PC performance popover from the chat header machine pill (live CPU, Memory, GPU/Network, Disk sparklines, Battery, one-tap machine move, and System Monitor jump); fixes false permission lockouts on thread handoff approval cards with inline Linked Environments setup and promoted thread-menu moves; unlocks non-blocking background voice transcription/cleanup/FIFO sending, strips stray Japanese spaces, and adds Android speech engine diagnostics (`Advanced (AICore)` vs `Basic`) in **Settings → Voice** and **Settings → About**; introduces a bounded two-level (RAM + SQLite) LRU thread cache and smart background prefetcher for instant thread revisits; locks Android scroll position when prepending earlier history; moves the `Settled / Snoozed · Undo` pill cleanly beneath the top header; upgrades tablet GitHub/Pulls/Issues and Usage navigation to press-and-hold sliding Liquid Glass controls with glass Pulls/Issues cards; fixes CJK-adjacent `**bold**` Markdown rendering; expands fonts to 13 UI (including 3 Japanese typefaces) + 6 monospace fonts with a self-rendered Liquid Glass picker; unifies compact Android chat transitions under a stationary glass header; keeps working threads at the top inside their project folders; and persists offline-settled threads reliably across cold restarts and reconnects.
- **16-State Activity Pill, OKLab Color Morphing & Upward Sliding Labels (`v2.4.47`)**: Expands the floating activity pill above the composer to 16 distinct live agent states (_Thinking / Searching / Searching web / Reading files / Planning / Editing files / Running command / Running tests / Building / Syncing Git / Using browser / Using device / Running agents / Compacting / Replying / Working_) across all 10 locales; upgrades its Android AGSL shader to continuous perceptual OKLab color and pattern interpolation (60fps during transitions, 30fps at rest) for snap-free transitions; adds shared Apple Liquid Glass spring width morphing with frame-0 width synchronization; and slides status labels smoothly upward on each transition.
- **Glowing Effort Composer, Animated Activity Pill, Voice Glow & PiP Device Window (`v2.4.46`)**: Adds a Gemini-style gradient effort border and halftone dot aura around the composer with a toggle, 6 presets and custom 4-stop HEX colors in **Settings → Appearance → Composer**; shows the active model name on the closed composer and keeps top effort, Ultracode and Fast mode glowing continuously; adds a phase-aware animated AGSL activity pill (_Thinking / Searching / Planning / Running command / Editing files / Working_) with an origami cat above the composer; adds a voice-reactive Liquid Glass glow, taller waveforms, and a draggable/resizable/dockable dictation window with real server-delivery confirmation; rebuilds the Android image viewer in GlassCode style and lets you open attached images while dictating; turns Android device previews into a faster floating PiP window; starts new chats cleanly without a project with time-of-day greetings and **Settings → Chat** defaults; and keeps menus, dialogs, pickers and chart chats dark over bright wallpapers.
- **System Monitor Crash Fix (`v2.4.45`)**: Usage → System no longer closes the app when the computer had slept, restarted or just updated its recorder.
- **System Monitor, Half-Year History & Math in Chat (`v2.4.44`)**: Usage → System becomes a full task manager for your Windows PC or Mac (live charts for every core, disk, network adapter, GPU and battery, a searchable process list, pause and scrub, a two-pane tablet layout) with history up to half a year, recorded by a light background recorder that survives restarts; formulas in chat render as math by default, also next to Japanese, Chinese or Korean text; segmented tabs stay where you tap them and the process list opens faster.
- **Liquid Glass Motion, Configurable Widgets & Tablet Layout (`v2.4.43`)**: Every glass menu, sheet, dialog, toast and the composer now moves as real glass that refracts what is under it (menus grow out of their button, sheets refract the chat, the composer grows line by line); switches, sliders and tabs get liquid thumbs; the Usage and Agents widgets show live data again at any size from 1×1 to 4×4 with a per-widget Settings screen from the long-press menu; tablets get seamless split headers, a resizable sidebar and section navigation for GitHub and Usage.
- **Changelog, In-App Actions Runs & Real Glass (`v2.4.42`)**: The update sheet shows what's in the new version and stays open while it downloads, the first launch after an update shows what's new, and Settings → About keeps the release notes; GitHub Actions run links from chat open inside the app with live job status and a re-run for failed jobs; the composer glass truly refracts the chat under it, voice model pickers and environment cards become Liquid Glass, and the app is dark mode only.
- **Switch Machines, Live Dictation & Background Updates (`v2.4.41`)**: A thread's header shows the machine it runs on, and one tap moves it to another linked machine (a running turn can be stopped and moved in one step); dictation shows live text while an on-device, environment or cloud model transcribes, and you can pick which model cleans it up; updates download in the background with a choice of download and install, download only, or not now; thread notifications show the project's icon and no longer fire when a subagent finishes; tab switching is faster, the composer glass refracts the chat under it, agent command rows no longer overlap, and a new Agents home-screen widget joins a redesigned usage widget.
- **Smoother Loading, Clearer Chats & Project Folders (`v2.4.40`)**: Opening a chat shows a spinner instead of empty placeholder boxes (every loading screen now spins), switching computers in the system monitor fades without a flicker, agent command/tool rows get a subtle tint and copy/share buttons look like buttons, the composer becomes clear refracting Liquid Glass like the header, and the Chats list groups active chats into collapsible project folders (toggle in the list filter menu).
- **Notifications That Clear Themselves (`v2.4.39`)**: Reading or settling a thread on any connected device clears its notification (a suspended app catches up the next time it opens), each thread keeps only its latest alert, and usage and limit-reset alerts share one group that clears when the app opens.
- **On-Device Offline Speech Recognition & Cohere Transcribe 2 (`v2.4.38`)**: Embeds `transcribe.cpp v0.6.0` on 64-bit Android (`arm64-v8a` / `x86_64`) for private CPU dictation without Google voice services, adds **Settings > Voice > Model** with CPU-ranked recommendations (`Cohere Transcribe 2 Nano` Q4/Q8, `SenseVoice Small`, `Canary 180M Flash`, `Fun-ASR Nano Multilingual`), resumable SHA-256-verified downloads, idle unload, one-tap fallback to System speech recognition, 10-locale translations, and upgrades the server catalog to `transcribe-cpp@0.6.0` with `Cohere Transcribe 2` & `Cohere Transcribe 2 Nano`.
- **Prism Terminal (`>_`) App Icons & Brand Marks (`v2.4.37`)**: Replaces all GlassCode app icons, Android Adaptive Icons, Material You monochrome icon, Android 12+ splash artwork, notification badges, widget SVG, and in-app brand marks with the Liquid Glass Prism Terminal (`>_`) identity.
- **Custom Notification Sounds (`v2.4.36`)**: Adds 13 built-in Android notification chimes across Cool, Cute, Playful, and Standard styles plus System default, with instant in-app preview playback, per-sound notification channel switching, and an OS channel settings shortcut in **Settings > Notifications > Notification sound**.
- **In-Composer Dictation, Model Popover & Perf (`v2.4.35`)**: Displays auto-scrolling multi-line live dictation directly inside the composer (hiding the floating pill on the active thread), unlocks `Fun-ASR Nano Multilingual` and `SenseVoice Small` for Japanese dictation with faster voice startup and inline cleanup skip, adds a compact anchored Liquid Glass model quick popover (favorites, draggable Thinking/Effort bar, Fast/Ultracode toggles), darkens dark-theme Android sheet scrims, optimizes Liquid Glass/cold-start/tab-switching performance and crash resilience, unifies Android thread action menus, and raises direct/LAN/Tailscale file attachments to 2 GiB.
- **Notifications, Voice & Liquid Glass Polish (`v2.4.31`)**: Adds local active-run and quota limit/reset notifications with per-kind toggles in Settings > Notifications, dictation language lock, live partial ticker, custom dictionary and send/resume actions, determinate upload progress rings, expandable Liquid Glass sheets, spring-animated menus, and WebView crash recovery.
- **CPU & GPU Temperature (`v2.4.30`)**: Usage > System graphs CPU and GPU temperature from Windows PCs and Apple Silicon Macs, with the recorded history.

<details>
<summary><strong>Earlier releases</strong></summary>

- **Compact Glass Agents Sheet (`v2.4.29`)**: The Agents sheet fits its list instead of taking half the screen, on blurred Liquid Glass like the cards.
- **System Monitor on Mac & Recorded History (`v2.4.28`)**: Usage > System works with Mac computers too, opens with the last few minutes already graphed, reconnects in about a second and shows its connection progress.
- **System Monitor & Glass Over ASCII (`v2.4.27`)**: Usage > System streams live stats from the connected Windows PC again, and cards and the tab bar keep real Liquid Glass refraction over the animated ASCII Animals background.
- **Working Glass Refraction & Header Radius (`v2.4.26`)**: The Liquid Glass lens shader compiles again with CodexBar-android's exact AGSL lens, so every Dev glass tuning slider now visibly changes the glass, headers use CodexBar's header material, and Appearance > Liquid Glass adds a Header corner radius slider.
- **CodexBar Dev Settings & Glass Defaults (`v2.4.25`)**: Dev glass tuning now follows CodexBar-android's Dev settings layout with group chips and a live glass preview, cards ship CodexBar's tuned glass defaults again, vertical scrolls that start on a glass slider no longer change its value, and the GitHub sign-in sits in a CodexBar-style card.
- **Dictation, Voice Pill & Slider Fixes (`v2.4.24`)**: Android dictation now rides out brief zero-sample microphone reads instead of failing with `The microphone stopped supplying audio.`, the recording pill floats above the New thread button with floating tabs, and lifted glass slider thumbs are no longer clipped at either end while pressing the track jumps the thumb under the finger like CodexBar-android.
- **CodexBar Strong-Refraction Header & Tab Bar, Cross-Tab Live Backdrop & ASCII Performance (`v2.4.23`)**: Restored `CodexBar-android`'s clear, unblurred strong-refraction `GlassPageHeader` (`blurRadius: 0`, `refraction: 0.55`, `bendReachScale: 4`, deep top-to-clear vertical scrim) and crisp `3dp` smoked-glass bottom `GlassNavigationBar` (`refraction: 0.56`, `bendReachScale: 1.6`); fixed the bug where the tab bar froze on a still background after leaving **Chats** by holding strong listener registrations in `T3GlassBackdropRegistry`, hoisting a stationary `T3GlassBackdropScopeView` across workspace tabs and settings transitions with multi-scope spatial compositing and `Choreographer` transition pulses, and invalidating on descendant updates; and eliminated heavy per-card `RenderEffect` shaders during ASCII Animals mode while adding low-latency `desynchronized` `#world` rendering, `0.35x` `#bokeh` buffering, and tap-only WebView IPC without altering the visual look.
- **Android Tablet Navigation Context & Foreground APK Updater Fix (`v2.4.21`)**: Provided a root `NavigationContainerRefContext` fallback across all sibling overlay/dialog/coordinator hosts outside `<Navigation />`, forwarded `NavigationContainerRefContext` and `NavigationHelpersContext` through `<OverlayPortal>` for Android tablet `presentationEnvelope` split-view panes (fixing the Galaxy Tab S11 Ultra `Couldn't find a navigation object` startup crash), added version tagging to `LaunchErrorBoundary`, and routed non-self-owned APK updates directly through the foreground Android system package installer to avoid Android 14–16 background-activity restrictions.
- **Live Content Glass Refraction, SegmentedControl Fix, Pinned Dev Tuning & OAP16 System Monitor (`v2.4.20`)**: Fixed selected-item label occlusion in `SegmentedControl` at rest, added active-scope ownership and live scroll/translation tracking so headers and navigation bars refract scrolling content on every screen rather than freezing across tab switches, wired `reach` and premultiplied-alpha specular gleam into `GlassLens` (even while ASCII Animals is active), softened header scrims and restored Liquid Glass depth across buttons/chips/inputs/composer, added a pinned multi-surface live calibration preview in **Dev glass tuning**, hardened Windows ConPTY system monitor bootstrapping into short stdin chunks with reactive CWD resolution, and added the live **System** tab to Desktop/Web **Usage**.
- **ASCII Animals Fullscreen Background Fix (`v2.4.19`)**: Fixed `react-native-webview`'s `containerStyle` splitting the screen 50/50 vertically, unmounted `T3GlassWallpaperView` while ASCII Animals is active, cleared translucent backdrop recording voids in `T3GlassSurfaceView`, and lightened card/canvas veils so the live ASCII Animals scene fills the entire background behind floating Liquid Glass panels.
- **Live System Monitor in Usage (`v2.4.18`)**: New **System** tab beside Cost, Tokens, and Limits with real-time CPU (per-core), memory, GPU, disk, network, drives, top processes, and battery for the connected Windows PC, plus three-minute history graphs, streamed over a temporary terminal with no server update needed.
- **ASCII Animals Animated Background (`v2.4.17`)**: Added the open-source ASCII Animals scene as an optional Labs background (Unsplash stays the default), drawn by the unmodified original renderer with all seven animals and every upstream tweak, plus tap interaction, background pause, and frame-rate / resolution controls.
- **Restored v2.4.13 Liquid Glass Blur & Controls, Custom Accent Color, Auto-Pagination, GitHub Auto-Sync & Chat Agent Filter (`v2.4.16`)**: Restored circular Liquid Glass pills, edge refraction, continuous corner rim highlights, Octocat bottom tab icon, and full frosted backdrop blur across cards, overlays, search bars, and Android sheets; added customizable app accent color presets + `#RRGGBB` hex input in **Appearance**; added automatic scroll loading for thread **Load earlier activity** and settled chat rows; added connected-server GitHub CLI auth/repo auto-sync and styled **Tech stack** icons/bars; added Chat **Agent & model** filtering and pull-to-refresh; and fixed Usage scroll jank, the `NavigationContainer` alert crash, and local Android notification toggling.
- **G4 Continuous Liquid Glass, Richer Thread Cards, Pull-to-Refresh, Voice Draft Preview & GitHub/Notification Fixes (`v2.4.14`)**: Applied `$L^5$` superellipse G4 curvature across native/Compose Liquid Glass surfaces, menus, dialogs, and static loading skeletons; deepened dark header scrim and Model Settings canvas contrast; enriched Chats rows with project, branch, PR, and model metadata; added chat pull-to-refresh and draft text/attachment visibility during voice input; and fixed GitHub public-profile auto-fallback, real commit/activity counts, widget-edit `Done` visibility, and false Android notification registration alerts.
- **Fixed Android Fabric `topSelect` Event Crash (`v2.4.13`)**: Resolved `Invariant Violation: Event cannot be both direct and bubbling: topSelect` when opening **Settings** or **Usage** by renaming the native event registration in `T3LiquidGlassModule`, `T3GlassComposeControls`, and `SegmentedControl.android.tsx` to `onSegmentSelect` with regression coverage in `liquidGlass.test.ts`.
- **Stationary Unified Headers & Zero Dark Scrim Seam**: Replaced jumping native Stack header transitions with stationary glass headers and fade transitions so list, detail, review, and tablet split-pane boundaries remain visually seamless.
- **Alpha-Fade Thread Composer Gradient**: Rebuilt the message input overlay fade using exact alpha `0%` background stops instead of solid opaque strips over wallpaper images.
- **Consistent Contrast Over Dynamic Wallpapers**: Enforced pure `#FFFFFF` ink on Dark Mode and `#000000` ink on Light Mode across frosted glass surfaces, paired with compact settings spacing and reliable Compose tab bar sizing on cold launch.

</details>

---

## Install & Build Android APK

### Option 1: Automated Cloud Build (Recommended)

Signed release APKs (`GlassCode-v*.apk`) and checksums (`SHA256SUMS.txt`) are built automatically via [`.github/workflows/glasscode-android-apk.yml`](.github/workflows/glasscode-android-apk.yml) on every release tag (`v*`):

1. Download **`GlassCode-v2.4.87.apk`** (or the latest release) from the [Releases](https://github.com/lingmulongtai/GlassCode/releases) page.
2. Verify checksum if desired (`sha256sum -c SHA256SUMS.txt`) and install it on your Android device (Android 8.0+ / API 26+).

### Option 2: Build Locally

Requires **Node.js 22+**, **Java 17 (JDK 17)**, and **Android SDK**.

```bash
# 1. Install workspace dependencies
pnpm install

# 2. Generate Expo Android native project & bundle
cd apps/mobile
APP_VARIANT=production npx expo prebuild --platform android --clean

# 3. Compile APK via Gradle
cd android
./gradlew assembleRelease --no-daemon --max-workers=2
```

> **Note:** On **Android 13+ (API 33+)**, Jetpack Compose AGSL refractive shader glass (`RuntimeShader`) runs with full hardware refraction. Older Android versions gracefully fall back to translucent backdrop blur.

### Automated CI Secrets

When forking this repository and running the release workflow under your own GitHub Actions secrets, configure:

| Secret Name                 | Purpose                                   |
| --------------------------- | ----------------------------------------- |
| `ANDROID_KEYSTORE_BASE64`   | Base64-encoded JKS/PKCS12 upload keystore |
| `ANDROID_KEYSTORE_PASSWORD` | Store password                            |
| `ANDROID_KEY_ALIAS`         | Key alias inside the keystore             |
| `ANDROID_KEY_PASSWORD`      | Key password                              |

If these secrets are not configured, the workflow automatically falls back to debug signing so CI builds still produce installable APKs.

---

## Keeping Up to Date with Upstream

This repository tracks `pingdotgg/t3code` via the `upstream` remote (`upstream/main`) and merges upstream improvements directly into GlassCode while preserving Android Liquid Glass components and CI workflows.

---

## License & Attribution

- Upstream **T3 Code** license: [LICENSE](./LICENSE)
- Third-party notices and acknowledgements (including **LiquidGlass-Android-Kit**, **CodexBar-android**, and Expo/React Native dependencies): [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)
