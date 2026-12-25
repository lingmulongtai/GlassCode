import { glassCodeReleaseTagPageUrl, type GitHubReleaseNotes } from "./github-apk-updates";
import { normalizeReleaseVersion } from "./release-notes";

export const BUNDLED_RELEASE_NOTES: Readonly<Record<string, string>> = {
  "2.4.69": [
    "- **Seamless Dark Launch Reveal (No Legacy Static Icon Flash)**: Replaces the static native splash icon on Android 12+ and iOS with transparent splash assets over `#060a14` so cold starts and Android Activity recreations transition cleanly into the Liquid Glass prism launch reveal without flashing the static app icon, and updates the unauthenticated welcome intro to the GlassCode brand mark.",
    "- **App-Independent Animation Speed & Android Developer Scale Compensation**: Adds an in-app **Animation speed** control (`0.25×`–`3.0×`, presets, and live spring preview) in **Settings → Appearance** for both Android and iOS, and automatically compensates for Android Developer Options' global animator duration scale so Jetpack Compose and Reanimated motions stay true to your chosen in-app speed even when OS animations are sped up (`0.5×`).",
    "- **Client Device Live System Monitor in Usage → System**: Lets you inspect your own Android or iOS device right alongside connected Macs and Windows PCs under **Usage → System** (selecting **This device** automatically when no PC is connected), with real-time CPU load/frequency scaling, RAM breakdown (including GlassCode app memory), internal storage, network throughput, battery watts/temperature, and thermal status badges.",
    "- **One-Tap Memory Cleanup & Cache Trim**: Adds a **Free memory** action in the client device monitor (with a quick header button on Android) that clears GlassCode's image memory cache, Android Liquid Glass blurred `RenderNode` caches, JS/Worklet heaps, URL cache, and triggers native GC while reporting exact before/after app footprint and available RAM changes.",
  ].join("\n"),
  "2.4.68": [
    "- **Responsive Keyboard Typing on Android (Zero Glow/Glass Storms & Chip Span Reuse)**: Pauses the 31 fps effort composer glow while typing so Android Liquid Glass backdrops stop redrawing every frame on top-effort, Fast, and Ultracode models; preserves inline `ComposerChipSpan` spans across edits instead of rebuilding `DynamicLayout` on every keystroke; guards unchanged native prop setters that reset Android IME state; and reuses unchanged native-echo payloads to skip per-keystroke Fabric commits.",
    "- **Lag-Free New Chat & Existing Chat Composition (Android & iOS)**: Isolates `NewTaskFlowProvider` from live prompt text via `useComposerDraftMeta`, pauses hidden drawer sidebar draft subscriptions while typing, keeps unsent draft lists stable past the 72-character title cap, separates thread model reconciliation from plain-text edits, canonicalizes `/goal`, `/plan`, `/side`, and `ultrathink` shell states, and defers workspace refreshes and `remark-math` parses until actually needed.",
    "- **Smoother iOS IME Composition & Layout Stability**: Protects active iOS IME composition (`markedTextRange`) from controlled selection overrides, extends native-echo payload reuse to iOS to avoid per-keystroke ShadowTree lock contention, and deduplicates redundant TextKit `sizeThatFits` measurements within the same frame.",
    "- **Faster Web & Desktop Chat Typing**: Replaces broad `$`/`\\` math guards with strict `mayContainMath` checks to skip per-keystroke WASM parses, adds a plain-text cursor fast-path, coalesces reading-position measurements into `requestAnimationFrame`, disables idle multiline DOM observers during active typing, reuses unchanged Shiki code-block decorations with debounced re-highlighting, suppresses autocomplete lookups during IME composition, eliminates `useComposerTypingGuard` and `composerDraftStore` per-keystroke churn, and deduplicates Electron `setIgnoreMenuShortcuts` calls.",
  ].join("\n"),
  "2.4.66": [
    "- **Antigravity Quick-Action Chips, Prominent Auto Mode & `/browser` Readiness**: Adds a compact Liquid Glass command chip bar above the composer for Antigravity threads (`/goal`, `/boost`, `/plan`, `/grill-me`, `/browser`, `/swarm`, `/compact`) paired with a 1-tap sandboxed **Auto** permission preset toggle, plus passive `/browser` & DevTools readiness diagnostics (`agy` version, `auto` mode, Node.js helper, `chrome-devtools-mcp`, and `chrome://inspect/#remote-debugging`) in Thread Settings and Provider Accounts.",
    "- **Native-Grade Artifacts Sheet, One-Tap Proceed / Revise & Thread Overview**: Exposes Antigravity session artifacts (`implementation_plan.md`, `walkthrough.md`, diagrams, and reports) in a dedicated Liquid Glass **Artifacts** sheet with Markdown, Mermaid, and clickable file links, adds a sticky **Proceed / Request changes** review bar to both plan artifacts and `ProposedPlanCard`, and adds a 1-tap **Overview** sheet uniting artifacts, diffs, active workers, linked PRs, and live preview URLs.",
    "- **Live Swarm Board, Persistent `/goal` Banner & Before / After Capture Compare**: Upgrades **Background work** into a live Swarm / Subagent activity board showing each worker's status (`Working` / `Waiting` / `Done` / `Error`), model, touched files with quick file-jump chips, and recent steps; adds a persistent Liquid Glass `/goal` banner below the header with 1-tap interrupt + stop-pursuing-goal aligned with `agy acp`; and adds a draggable **Before / After** image comparison modal and 1-tap **Live preview** link in **Media, links & docs**.",
    "- **Minimal Assistant Footer Action Bar**: Replaces boxed chat footer buttons with a clean borderless icon bar (`Copy`, `Share`, `Read aloud`, and `⋯` overflow menu housing message timestamps and **Branch in new chat**) aligned flush with assistant text for a quieter, modern chat layout.",
  ].join("\n"),
  "2.4.65": [
    "- **Major Battery Life Upgrade (0 fps Idle Chats & Radio Savings)**: Settles the effort composer glow to a crisp static aura at rest (stopping 31 fps idle AGSL shaders and 120 Hz `Choreographer` busy-spins), relaxes mobile WebSocket keepalive pings from 10 s to 35 s so cellular modems enter RRC Idle while reading, pauses background route probes / query polling / terminal cursors / inactive `SystemMonitor` streams cleanly, caps iOS screen-lock grace tasks at 15 s, and eliminates idle notification/widget bridge churn.",
    "- **Smoother Chat Scrolling & Streaming (No More Chat-Specific Jank)**: Restores React Compiler caching across `ThreadFeed` so tool updates stop re-rendering every visible message, skips `ReadAloudMarkdownText` double-renders when Read Aloud is off or streaming, enables native Markdown `streaming` mode with a 96-entry prep LRU cache and 35 ms long-stream throttle, caps oversized `diff`/code/JSON tool outputs cleanly, fixes subagent streaming isolation leaks, and removes per-pixel viewability and `LinearTransition` overhead on regular rows.",
    "- **Faster Android Liquid Glass Without Compromising Visuals**: Adds a mathematically bit-identical 1-tap interior fast-path in `GlassLens.kt` (66.7% fewer texture fetches across panel interiors), culls off-screen `CONTENT`/`BENEATH` surfaces, prunes unnecessary `OnPreDrawListener` registrations, avoids `GlassTuning` / scope-lookup allocations per draw, raises FBO settle hysteresis, and prevents nested buttons inside cards and sheets from double-refracting.",
    "- **iOS / iPad GPU Polish & Hidden-Tab Subscription Freezing**: Caps iOS ASCII Animals to 1 active `WKWebView` with occlusion and split-view tap alignment, replaces stacked double-blur iOS popovers with a single frosted `BlurView` pass, streamlines unselected iPad sidebar cards and `HomeScreen` draw distance, and freezes hidden workspace/GitHub/Usage/PR/Issue/Workflow subscriptions while keeping swipe-back and tab swiping flash-free.",
  ].join("\n"),
  "2.4.64": [
    "- **Much Faster Cold-Cache Photo Chats**: Inspects actual PNG alpha pixels so opaque RGBA AI-generated PNGs encode as compact JPEGs (~15× smaller than lossless PNGs), routes non-standalone Markdown images (lists, tables, linked & consecutive images) through the image proxy, batches asset URL minting into a single WebSocket RPC, passes stored dimensions + 360px buckets to 2-up thumbnails, eliminates redundant `onLayout` re-renders, and adds a Windows PowerShell resizer fallback when `ffmpeg` is absent.",
    "- **Butter-Smooth Top & Bottom Scrolling in Media, Links & Docs**: Removes per-pixel scrolling AGSL glass FBOs from the gallery header/footer and adds an Android off-screen `ComposeGlassSurface` viewport cull, enables `LegendList` item recycling with zero-flash remounts and virtualized `Docs`/`Links` rows, fixes Android tablet overlaid gallery headers, and resolves iOS inset jitter at list boundaries.",
    "- **Liquid Glass Video Player HUD on Android**: Replaces Android's stock ExoPlayer overlay across chats, fullscreen previews, files, PRs, and embedded PPTX slides with floating Liquid Glass transport orbs (`-10s` / Play-Pause-Replay / `+10s`), a lifted tactile Liquid Glass scrubber pill with live time preview, playback speed & mute pills, double-tap seek, and an edge-to-edge fullscreen modal.",
    '- **Instant "What\'s New" After Updates**: Bundles each release\'s real changelog directly inside the app so "What\'s new" appears right on first launch with zero GitHub network delay, and syncs GitHub Releases automatically from the same changelog.',
  ].join("\n"),
  "2.4.63": [
    "- **Unified Tablet Split-View Backdrop (Android Tablet & iPad)**: Removes the 24dp glowing seam halo in `ChatPaneVeil` and harmonizes pinned sidebar, empty detail (`Select a thread`, GitHub, Usage, Settings), and active chat veil luminance while keeping full wallpapers on single-column phones.",
    '- **Accurate Waiting Notifications & In-Chat Waiting / Stop Bar**: Stops premature "Thread completed" alerts while waiting on subagents, remote children, background tasks, or one-shot timers, and adds a live Liquid Glass waiting status pill with a 1-tap **Stop** bar inside open chats across Android, iPhone, and iPad.',
    "- **Hold-Slide System Monitor Rail, Glass Pill Toggles & Rolling Numbers**: Adds a hold-and-slide Liquid Glass vertical device rail and rounded pill `SegmentedControl` toggles in **Usage → System → Performance**, plus directional rolling numbers across Usage, System Monitor, and GitHub KPIs and left-to-right **Limits** bar growth animations.",
  ].join("\n"),
};

export function getBundledReleaseNotes(
  version: string | null | undefined,
): GitHubReleaseNotes | null {
  const normalized = normalizeReleaseVersion(version);
  if (!normalized) return null;
  const changelog = BUNDLED_RELEASE_NOTES[normalized]?.trim();
  if (!changelog) return null;
  return {
    version: normalized,
    tagName: `v${normalized}`,
    releasePageUrl: glassCodeReleaseTagPageUrl(normalized),
    changelog,
  };
}
