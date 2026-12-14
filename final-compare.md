# Android Liquid Glass Motion Capture — Baseline vs Final Verification (`d5b83bdf44`)

- **Baseline:** `main` + harness (`944dc61e72`), package `com.lingmulongtai.glasscode`
- **Final:** `origin/glass/integration` (`d5b83bdf44` — all workstreams A, B, C, D, F, W, T, G, H1, H2), package `com.lingmulongtai.glasscode.final` (`--app-id-suffix .final`)
- **Device:** Android Emulator `emulator-5554` (AVD `glasscode_api35`, API 35, ABI `x86_64`, `dark` / `t3-code`)
  - **Phone:** `1080×2400` (`420dpi`) — all 12 scenarios ([baseline/summary.md](baseline/summary.md) vs [final/summary.md](final/summary.md))
  - **Tablet:** `2560×1600` (`320dpi`, default host GPU — no `nvoglv64.dll` crash) — 5 scenarios (`feed-scroll`, `thread-settings-sheet`, `dialog`, `tab-switch`, `push-pop`; [baseline/tablet/summary.md](baseline/tablet/summary.md) vs [final/tablet/summary.md](final/tablet/summary.md))
  - **Widgets:** Android Glance `Agents` and `Subscription usage` widgets at `4×2` and `2×2` on the home screen + `Settings → Widgets` + per-widget config screens (`final/widgets/`)
- **AGSL Shader & Crash Audit (`logcat-glass.txt`):** **PASS on all runs** — `0` AGSL / `RuntimeShader` compile errors and `0` fatal crashes (Baseline phone: 2 lines, Baseline tablet: 8 lines, Final phone: 4 lines, Final tablet: 2 lines).

---

## 1. Idle Frame Repaint Audit (5s idle, threshold <= 10 frames)

| Screen | Baseline (5s) | Final (5s) | Delta | Verdict |
| --- | ---: | ---: | ---: | --- |
| `thread-composer` | **305** (FAIL) | **0** (PASS) | **-305** | **FIXED** — ~61 fps continuous idle repaint loop eliminated |
| `settings-appearance-switches` | 0 (PASS) | 0 (PASS) | 0 | PASS |
| `settings-usage-segmented` | 0 (PASS) | 0 (PASS) | 0 | PASS |
| `home-floating-nav` | 1 (PASS) | 0 (PASS) | -1 | PASS |

---

## 2. Per-Scenario Comparison: Baseline vs Final

### Phone (`1080×2400`, 12 scenarios)

| Scenario | Baseline Status | Final Status | Baseline Frames / Dur | Final Frames / Dur | Baseline Jank (gfxinfo) | Final Jank (gfxinfo) | Sheets (Before → Final) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `feed-scroll` | ok | ok | 45f / 1840ms | 41f / 1700ms | 14.8% (15/101), p90 48ms / p99 150ms | 22.9% (19/83), p90 69ms / p99 150ms | [before](baseline/feed-scroll/sheet-01.jpg) → [final](final/feed-scroll/sheet-01.jpg) |
| `composer-expand` | ok | ok | 128f / 14840ms | 128f / 15620ms | 3.6% (31/852), p90 34ms / p99 48ms | **64.8% (186/287), p90 48ms / p99 85ms** | [before](baseline/composer-expand/sheet-01.jpg) → [final](final/composer-expand/sheet-01.jpg) |
| `keyboard` | ok | ok | 48f / 1960ms | 55f / 2400ms | — | — | [before](baseline/keyboard/sheet-01.jpg) → [final](final/keyboard/sheet-01.jpg) |
| `model-picker` | ok | ok | 128f / 5470ms | 109f / 4530ms | — | — | [before](baseline/model-picker/sheet-01.jpg) → [final](final/model-picker/sheet-01.jpg) |
| `header-menu` | ok | ok | 128f / 6950ms | 120f / 4990ms | — | — | [before](baseline/header-menu/sheet-01.jpg) → [final](final/header-menu/sheet-01.jpg) |
| `thread-settings-sheet` | ok | ok | 106f / 4400ms | 113f / 4690ms | — | — | [before](baseline/thread-settings-sheet/sheet-02.jpg) → [final](final/thread-settings-sheet/sheet-02.jpg) |
| `dialog` | ok | ok | 107f / 4450ms | 100f / 4160ms | — | — | [before](baseline/dialog/sheet-01.jpg) → [final](final/dialog/sheet-01.jpg) |
| `toast` | ok | ok | 118f / 4910ms | 124f / 5270ms | — | — | [before](baseline/toast/sheet-02.jpg) → [final](final/toast/sheet-04.jpg) |
| `tab-switch` | ok | ok | 61f / 2520ms | 74f / 3080ms | — | — | [before](baseline/tab-switch/sheet-01.jpg) → [final](final/tab-switch/sheet-01.jpg) |
| `push-pop` | ok | ok | 118f / 4890ms | 114f / 4730ms | — | — | [before](baseline/push-pop/sheet-03.jpg) → [final](final/push-pop/sheet-03.jpg) |
| `settings-scroll` | ok | ok | 128f / 13940ms | 128f / 18830ms | — | — | [before](baseline/settings-scroll/sheet-03.jpg) → [final](final/settings-scroll/sheet-03.jpg) |
| `idle-frames` | **failed** (`thread-composer=305`) | **ok** (all `0`) | 305 max / 70394ms | **0 max** / 70106ms | — | — | — |

### Tablet (`2560×1600 @ 320dpi`, 5 scenarios)

| Scenario | Baseline Status | Final Status | Baseline Frames / Dur | Final Frames / Dur | Baseline Jank (gfxinfo) | Final Jank (gfxinfo) | Sheets (Before → Final) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `tablet/feed-scroll` | ok | ok | 67f / 3140ms | 55f / 2370ms | 84.9% (45/53), p90 105ms / p99 150ms | **17.4% (15/86), p90 65ms / p99 150ms** | [before](baseline/tablet/feed-scroll/sheet-01.jpg) → [final](final/tablet/feed-scroll/sheet-01.jpg) |
| `tablet/thread-settings-sheet` | *(not in baseline)* | ok | — | 127f / 5800ms | — | — | [final](final/tablet/thread-settings-sheet/sheet-02.jpg) |
| `tablet/dialog` | *(not in baseline)* | ok | — | 103f / 4340ms | — | — | [final](final/tablet/dialog/sheet-01.jpg) |
| `tablet/tab-switch` | ok | ok | 68f / 2820ms | 82f / 3910ms | — | — | [before](baseline/tablet/tab-switch/sheet-03.jpg) → [final](final/tablet/tab-switch/sheet-03.jpg) |
| `tablet/push-pop` | ok | ok | 127f / 5410ms | 128f / 6550ms | — | — | [before](baseline/tablet/push-pop/sheet-03.jpg) → [final](final/tablet/push-pop/sheet-02.jpg) |

> All 5 tablet scenarios completed cleanly in a single combined run (the earlier `after` tablet pill/sidebar wedge no longer blocks `push-pop`).

---

## 3. H1 Perf Caching Audit (Stale / Frozen Glass Check)

Every contact sheet was checked frame-by-frame specifically for stale or frozen glass caused by H1's output-layer caching (`T3GlassSurfaceView.kt`) and bounded dirty-rect / scrollbar suppression (`T3GlassBackdropScopeView.kt`, `T3GlassBackdropRegistry.kt`):

- **Phone `feed-scroll` (header + composer + `v` pill over flinging feed) — NO STALE / FROZEN GLASS:** Blue chat bubbles and text enter and exit the top header glass ([final/feed-scroll/sheet-01.jpg](final/feed-scroll/sheet-01.jpg) `#14, #19..#21, #25..#26`; [sheet-02.jpg](final/feed-scroll/sheet-02.jpg) `#32..#33, #38..#40`) and bottom composer / `v` scroll-to-bottom pill (`sheet-01.jpg` `#18, #21, #24..#26`; `sheet-02.jpg` `#36..#40`) in frame-exact sync, clearing immediately once the bubble passes.
- **Tablet `feed-scroll` (wide header + composer over flinging feed) — NO STALE / FROZEN GLASS:** Live blue bubbles refract cleanly under both header and composer ([final/tablet/feed-scroll/sheet-01.jpg](final/tablet/feed-scroll/sheet-01.jpg) `#3, #9..#10, #26, #30`; [sheet-02.jpg](final/tablet/feed-scroll/sheet-02.jpg) `#34`), while jank dropped nearly 5× (`84.9% → 17.4%`).
- **Phone & Tablet `thread-settings-sheet` drag — NO STALE / FROZEN GLASS:** Dragging the in-window glass sheet upward over the blue bubbles and downward off them tracks screen-locked content on every frame ([final/thread-settings-sheet/sheet-02.jpg](final/thread-settings-sheet/sheet-02.jpg) `#36..#42, #56..#63`; [final/tablet/thread-settings-sheet/sheet-01.jpg](final/tablet/thread-settings-sheet/sheet-01.jpg) `#25..#31`, [sheet-02.jpg](final/tablet/thread-settings-sheet/sheet-02.jpg) `#32..#63`, [sheet-03.jpg](final/tablet/thread-settings-sheet/sheet-03.jpg) `#64..#71`).
- **Anchored Menus & Dialogs (`model-picker`, `header-menu`, `dialog`, `tablet/dialog`, `toast` menu) — NO STALE / FROZEN GLASS:** Screen-locked refraction stays accurate through every open, submenu, and close morph frame.
- **Phone `tab-switch` (floating nav glass over horizontally sliding panes) — NO STALE / FROZEN GLASS:** Moving GitHub contribution grid and Settings rows refract live inside the bottom floating pill bar ([final/tab-switch/sheet-01.jpg](final/tab-switch/sheet-01.jpg) `#8..#11, #30..#31`; [sheet-02.jpg](final/tab-switch/sheet-02.jpg) `#48..#55`).
- **H1 side-effects / regressions to note loudly:**
  1. **`composer-expand` typing jank is STILL REGRESSED vs baseline (`64.8%`, 186/287 janky frames, p90 48ms / p99 85ms vs baseline `3.6%`, 31/852, p90 34ms / p99 48ms).** H1 cut total rendered frames (`852 → 287`), but absolute janky frames rose 6× (`31 → 186`) and `p99` stayed elevated (`85ms`).
  2. **`composer-expand` delayed feed snap-down (`~500ms` after collapse):** Deferring the Android feed inset commit (`ANDROID_COMPOSER_INSET_SETTLE_MS = 260` in `composerMotion.ts` after the height spring settles) leaves a blank gap above the collapsed 1-line composer for 5 frames ([final/composer-expand/sheet-04.jpg](final/composer-expand/sheet-04.jpg) `#96..#100`) before snapping the messages down in 1 frame (`#100 → #101`).

---

## 4. Frame-by-Frame Defect Verdicts (Baseline List #1–#12 + New Regressions)

| # | Defect | Scenario(s) | Verdict | Frame-by-Frame Evidence (Baseline → Final) | Likely Responsible File(s) |
| ---: | --- | --- | --- | --- | --- |
| 1 | **Continuous idle repaint loop on thread screen** (`305 frames / 5s`) | `idle-frames` | **FIXED** | Baseline `thread-composer = 305` → Final `thread-composer = 0` (all 4 idle screens = `0`). | — |
| 2 | **Anchored menus `scale+fade`, missing blur frame & stretched background** | `model-picker`, `header-menu`, `toast` | **FIXED** | • `model-picker`: [final/model-picker/sheet-01.jpg](final/model-picker/sheet-01.jpg) `#19..#24` morphs cleanly from bottom-right trigger; [sheet-03.jpg](final/model-picker/sheet-03.jpg) `#88..#92` morphs cleanly back with blur intact.<br>• `header-menu`: [final/header-menu/sheet-02.jpg](final/header-menu/sheet-02.jpg) `#34..#37` opens with blur + icons on frame 1 (no ghost/missing-blur frame); [sheet-04.jpg](final/header-menu/sheet-04.jpg) `#97..#99` `Snooze` submenu and `#114..#116` dismiss morph cleanly.<br>• `toast` long-press menu: [final/toast/sheet-01.jpg](final/toast/sheet-01.jpg) `#3..#6` closes via blurred morph. | — |
| 3 | **Flat dark composer glass during scroll & wallpaper bleed inside composer** | `feed-scroll`, `keyboard`, `composer-expand` | **FIXED** | Live blue bubbles and text refract cleanly through composer & `v` pill during scroll ([final/feed-scroll/sheet-01.jpg](final/feed-scroll/sheet-01.jpg) `#18, #24..#26`, [sheet-02.jpg](final/feed-scroll/sheet-02.jpg) `#36..#40`); glowing butterfly wallpaper bleed is completely gone in `keyboard` and `composer-expand`. *(Note: phone `feed-scroll` jank rose slightly from `14.8%` to `22.9%`, p90 `48ms → 69ms`.)* | — |
| 4 | **Toast 0-frame hard pop-in** *(+ NEW exit regression on `Undo`)* | `toast` | **FIXED enter / REGRESSED exit** | • **Enter fixed:** [final/toast/sheet-02.jpg](final/toast/sheet-02.jpg) `#40→#43` rises smoothly across 3 frames.<br>• **NEW exit regression:** Tapping `Undo` slides the toast **down on top of the compose FAB** ([final/toast/sheet-04.jpg](final/toast/sheet-04.jpg) `#99→#101`), holds it covering the FAB for 5 frames (`#101..#105`, ~200ms), then pops it out in 1 frame (`#105→#106`). Root cause: `androidToastExiting` animates `originY` downward with no opacity fade and no parent clip. | `apps/mobile/src/components/ui/Toast.tsx` (L378–405), `apps/mobile/src/components/ui/toastMotion.android.ts` |
| 5 | **Settings back-snap, split-screen push & segmented wallpaper flash** | `settings-scroll` | **FIXED** *(minor 1f Usage reveal blank & 1f header lag)* | `Appearance → Settings` back ([final/settings-scroll/sheet-02.jpg](final/settings-scroll/sheet-02.jpg) `#61→#62`) and `Tokens → Cost` segmented slide ([sheet-04.jpg](final/settings-scroll/sheet-04.jpg) `#104..#118`) are clean.<br>*Minor remaining:* `Settings → Usage` header updates 1 frame after body arrives ([sheet-03.jpg](final/settings-scroll/sheet-03.jpg) `#91→#92`), and mounting `UsageAccessCard` from `opacity: 0` leaves 1 blank butterfly-wallpaper frame (`#94`) before the spring reveal (`#95→#96`). | `apps/mobile/src/features/usage/UsageAccessCard.tsx` (L66–91), `apps/mobile/src/features/usage/UsageRouteScreen.tsx` |
| 6 | **Tablet high-res scroll severe jank (`84.9%`, `p90 105ms`)** | `tablet/feed-scroll` | **FIXED / IMPROVED** | Baseline `84.9% (45/53), p90 105ms / p99 150ms` → Final **`17.4% (15/86), p90 65ms / p99 150ms`** (nearly 5× lower jank rate with smooth multi-frame live refraction in [final/tablet/feed-scroll/sheet-01.jpg](final/tablet/feed-scroll/sheet-01.jpg)). | `apps/mobile/modules/t3-liquid-glass/android/src/main/java/expo/modules/t3liquidglass/T3GlassBackdropScopeView.kt`, `T3GlassSurfaceView.kt` |
| 7 | **Keyboard rise vertical dip & dismiss tint pop** | `keyboard` | **FIXED** | Both IME rise ([final/keyboard/sheet-01.jpg](final/keyboard/sheet-01.jpg) `#12..#17`) and dismiss ([sheet-02.jpg](final/keyboard/sheet-02.jpg) `#31..#35`) track monotonically across 5 smooth frames with zero dip, zero wallpaper bleed, and zero tint pop. | — |
| 8 | **Composer collapse 1-frame snap, line-wrap text scroll glitch & typing jank** | `composer-expand` | **FIXED wrap & collapse / REGRESSED jank + delayed feed snap** | • **Fixed:** Line-wrap text scroll glitch is gone across 1→2→3→4 lines ([final/composer-expand/sheet-01.jpg](final/composer-expand/sheet-01.jpg) `#21..#29`, [sheet-02.jpg](final/composer-expand/sheet-02.jpg) `#48..#51`, [sheet-03.jpg](final/composer-expand/sheet-03.jpg) `#66..#67`); collapse animates smoothly ([sheet-03.jpg](final/composer-expand/sheet-03.jpg) `#94..#95` → [sheet-04.jpg](final/composer-expand/sheet-04.jpg) `#96`).<br>• **Regressed (jank):** `3.6% (31/852), p90 34ms / p99 48ms` → **`64.8% (186/287), p90 48ms / p99 85ms`** (6× absolute janky frames).<br>• **New visual hitch:** Feed stays shifted up for ~500ms after collapse (`sheet-04.jpg` `#96..#100`) then snaps down in 1 frame (`#100→#101`) due to `ANDROID_COMPOSER_INSET_SETTLE_MS = 260`. | `apps/mobile/src/components/ComposerSurface.tsx`, `apps/mobile/src/components/composerMotion.ts` (L334), `apps/mobile/src/features/threads/ThreadDetailScreen.tsx`, `apps/mobile/modules/t3-liquid-glass/android/src/main/java/expo/modules/t3liquidglass/T3GlassSurfaceView.kt` |
| 9 | **Sheet refracts wallpaper flowers instead of underlying thread messages** | `thread-settings-sheet`, `tablet/thread-settings-sheet` | **FIXED** | Both phone `GitOverview` ([final/thread-settings-sheet/sheet-01.jpg](final/thread-settings-sheet/sheet-01.jpg) `#24..#31`, [sheet-02.jpg](final/thread-settings-sheet/sheet-02.jpg) `#32..#63`, [sheet-03.jpg](final/thread-settings-sheet/sheet-03.jpg) `#89..#94`) and tablet centered `Branches & worktrees` ([final/tablet/thread-settings-sheet/sheet-01.jpg](final/tablet/thread-settings-sheet/sheet-01.jpg) `#25..#31`, [sheet-02.jpg](final/tablet/thread-settings-sheet/sheet-02.jpg) `#32..#63`, [sheet-03.jpg](final/tablet/thread-settings-sheet/sheet-03.jpg) `#64..#71`) render in-window with `backdropChannel="content"` and refract live screen-locked chat bubbles throughout rise, drag, and close. | — |
| 10 | **Confirmation dialog 0-frame hard pop-in & instant vanish** | `dialog`, `tablet/dialog` | **FIXED** | Both phone ([final/dialog/sheet-01.jpg](final/dialog/sheet-01.jpg) `#19..#22` enter, [sheet-03.jpg](final/dialog/sheet-03.jpg) `#88..#92` exit) and tablet ([final/tablet/dialog/sheet-01.jpg](final/tablet/dialog/sheet-01.jpg) `#6..#9` enter, [sheet-03.jpg](final/tablet/dialog/sheet-03.jpg) `#78..#81` exit) morph cleanly around center over 4 frames with live screen-locked refraction. | — |
| 11 | **Push thread-load delay & Back-pop header/body collision** | `push-pop`, `tablet/push-pop` | **FIXED push slide / REGRESSED feed reveal latency** | • **Push slide fixed:** Home and Thread slide cleanly side-by-side with the Thread header attached to the Thread screen ([final/push-pop/sheet-02.jpg](final/push-pop/sheet-02.jpg) `#42..#47`, zero header/body overlap).<br>• **REGRESSED feed reveal:** Once on the thread screen, `GlassChatFeedSkeleton` (blue morphing polygon with `settling === true`) stayed stuck for **>2.8s** on phone without ever revealing messages before the clip ended ([final/push-pop/sheet-02.jpg](final/push-pop/sheet-02.jpg) `#46` → [sheet-04.jpg](final/push-pop/sheet-04.jpg) `#113`, `4708ms` — worse than baseline's `2.21s`!). On tablet, Thread #1 also stayed on the spinning polygon for `~2.35s` before popping in 1 frame ([final/tablet/push-pop/sheet-01.jpg](final/tablet/push-pop/sheet-01.jpg) `#0` → [sheet-02.jpg](final/tablet/push-pop/sheet-02.jpg) `#52`, `2658ms`) and Thread #2 spun past `4599ms` ([sheet-03.jpg](final/tablet/push-pop/sheet-03.jpg) `#77..#95`). | `apps/mobile/src/features/threads/ThreadFeed.tsx` (L3924, L4548–4682), `apps/mobile/src/features/threads/threadFeedLanding.ts`, `apps/mobile/src/components/ui/GlassSkeleton.tsx` |
| 12 | **Tab-bar glass pill ahead of JS screen switch + tablet pill/sidebar desync** | `tab-switch`, `tablet/tab-switch` | **FIXED on phone / STILL PRESENT on tablet** | • **Phone FIXED:** Pill and horizontal pane track slide in lockstep across `Chats → GitHub → Settings → Chats` with zero snap-back and live refraction ([final/tab-switch/sheet-01.jpg](final/tab-switch/sheet-01.jpg) `#3..#11, #24..#31`, [sheet-02.jpg](final/tab-switch/sheet-02.jpg) `#46..#56`).<br>• **Tablet STILL PRESENT:** Permanent wedge is gone (`Chats → GitHub` now ~125ms in [final/tablet/tab-switch/sheet-01.jpg](final/tablet/tab-switch/sheet-01.jpg) `#10→#13`), **but** rapid `GitHub → Settings → Chats` still lags `Settings` by ~580ms ([sheet-02.jpg](final/tablet/tab-switch/sheet-02.jpg) `#20→#34`), commits a stale `Settings/Environments` detail mount **830ms after `Chats` was tapped** (`#41 2013ms` tap → `#61 2847ms` mount), and leaves `Settings` visible while the native pill sits on `Chats` through `#73 (3347ms)` (>1.3s). | `apps/mobile/src/features/layout/workspace/AndroidWorkspaceTabsProvider.tsx` (L169–248), `apps/mobile/src/features/layout/workspace/AndroidWorkspaceNavigation.android.tsx` |

---

## 5. Android Home-Screen Widgets Verification (Workstream W)

All 5 widget screenshots were captured on `emulator-5554` (`com.lingmulongtai.glasscode.final`, `dark` / `t3-code`, paired to showcase fixture servers):

| Check | Screenshot | Result & Visual Observations |
| --- | --- | --- |
| **Widget Settings Screen** (`Settings → Widgets`) | [settings-widgets.jpg](final/widgets/settings-widgets.jpg) | **PASS** — Renders `Placed widgets`, `Add Agents widget`, `Add Subscription usage widget`, `Quick preview`, and `Refresh all widgets` cleanly in Liquid Glass. *(Minor: `estimateWidgetGridCells` labels Pixel's 4×2 `360×224 dp` cell as `5×3` because it divides by One UI's 82dp width step.)* |
| **Usage Widget Config** (`SettingsWidgetConfig`) | [widget-config-usage.jpg](final/widgets/widget-config-usage.jpg) | **PASS** — Live preview renders real paired Claude limits (`Weekly 27%`, `Session 88%`, `Updated just now`), size presets (`1×1`..`4×1`), style presets (`Liquid Glass`, `Solid`, `Transparent`, `Match One UI`), color mode, corner shape, and toggles cleanly. |
| **Agents Widget Config** (`SettingsWidgetConfig`) | [widget-config-agents.jpg](final/widgets/widget-config-agents.jpg) | **MINOR LAYOUT DEFECT** — Preview shows 3 sample agent rows (`Needs approval`, `Working`, `Done`), **but** the bottom `"Updated just now"` footer overlaps directly on top of the 3rd row's subtitle (`glasscode-web · gemini-4-neon · 15m ago`) at `360×224 dp`. Likely file: `apps/mobile/src/features/settings/widgets/WidgetLivePreview.tsx`. |
| **Home Screen — 4×2** (Agents + Usage) | [home-widgets-4x2.jpg](final/widgets/home-widgets-4x2.jpg) | **PASS** — Both Glance widgets pin cleanly via `requestPinAppWidget` and render crisp Liquid Glass surfaces with specular borders & refresh buttons. `Usage` shows live `Claude` `Session 88%` (`4h 5m`) and `Weekly 27%` (`18h 15m`) bars with pace markers. `Agents` renders cleanly (`No active agents`, `Updated just now` on idle fixture threads). |
| **Home Screen — 2×2** (Agents + Usage) | [home-widgets-2x2.jpg](final/widgets/home-widgets-2x2.jpg) | **PASS** — Both widgets resize cleanly to 2×2 (`COMPACT_SQUARE`) on the launcher grid; `Usage` compactly fits both `Session 88%` & `Weekly 27%` bars with pace markers without truncation, `Agents` fits cleanly, and Pixel Launcher's reconfigurable edit pencil appears as configured. |
