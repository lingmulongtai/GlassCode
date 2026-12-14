# Android Liquid Glass Motion Capture

- **Ref:** `t3/mobile-motion-capture-harness` (`944dc61e72`)
- **Device:** `emulator-5554` (1080×2400, ABI `x86_64`)
- **Appearance / Theme:** `dark` / `t3-code`
- **Generated:** `2026-12-14T00:55:02.483Z`

## Glass Shader & Crash Audit

PASS — 0 AGSL lens shader compile errors and 0 fatal crashes (2 matched glass/runtime log lines in [logcat-glass.txt](logcat-glass.txt)).

## Idle Frame Repaint Audit

> **FAIL:** Continuous repaint loop detected (threshold <= 10 frames / 5s idle): thread-composer=305.

| Screen | Status | Total Frames (5s) | Threshold | Verdict |
| --- | --- | ---: | ---: | --- |
| `thread-composer` | ok | 305 | <= 10 | FAIL (> threshold) |
| `settings-appearance-switches` | ok | 0 | <= 10 | PASS |
| `settings-usage-segmented` | ok | 0 | <= 10 | PASS |
| `home-floating-nav` | ok | 1 | <= 10 | PASS |

## Scenarios

| Scenario | Status | Target Found | Frames | Duration | Jank (gfxinfo) | Artifacts |
| --- | --- | --- | ---: | ---: | --- | --- |
| `feed-scroll` | ok | yes ("android.widget.ScrollView" @ (540,1200) [0,0..1080,2400]) | 45 | 1840ms | 14.8% (15/101), p90 48ms / p99 150ms | [sheet-01.jpg](feed-scroll/sheet-01.jpg), [sheet-02.jpg](feed-scroll/sheet-02.jpg), [slow.mp4](feed-scroll/slow.mp4), [raw.mp4](feed-scroll/raw.mp4) |
| `composer-expand` | ok | yes ("Ask anything" @ (480,2259) [159,2211..801,2306]) | 128 | 14840ms | 3.6% (31/852), p90 34ms / p99 48ms | [sheet-01.jpg](composer-expand/sheet-01.jpg), [sheet-02.jpg](composer-expand/sheet-02.jpg), [sheet-03.jpg](composer-expand/sheet-03.jpg), [sheet-04.jpg](composer-expand/sheet-04.jpg), [slow.mp4](composer-expand/slow.mp4), [raw.mp4](composer-expand/raw.mp4) |
| `keyboard` | ok | yes ("Ask anything" @ (480,2259) [159,2211..801,2306]) | 48 | 1960ms | — | [sheet-01.jpg](keyboard/sheet-01.jpg), [sheet-02.jpg](keyboard/sheet-02.jpg), [slow.mp4](keyboard/slow.mp4), [raw.mp4](keyboard/raw.mp4) |
| `model-picker` | ok | yes ("Model and reasoning settings, gpt-5.4" @ (872,2258) [810,2200..933,2315] -> "gpt-5.4" @ (526,1554) [225,1529..827,1579]) | 128 | 5470ms | — | [sheet-01.jpg](model-picker/sheet-01.jpg), [sheet-02.jpg](model-picker/sheet-02.jpg), [sheet-03.jpg](model-picker/sheet-03.jpg), [sheet-04.jpg](model-picker/sheet-04.jpg), [slow.mp4](model-picker/slow.mp4), [raw.mp4](model-picker/raw.mp4) |
| `header-menu` | ok | yes ("More actions" @ (986,241) [923,178..1049,304] -> "Snooze" @ (721,1233) [408,1175..1033,1291]) | 128 | 6950ms | — | [sheet-01.jpg](header-menu/sheet-01.jpg), [sheet-02.jpg](header-menu/sheet-02.jpg), [sheet-03.jpg](header-menu/sheet-03.jpg), [sheet-04.jpg](header-menu/sheet-04.jpg), [slow.mp4](header-menu/slow.mp4), [raw.mp4](header-menu/raw.mp4) |
| `thread-settings-sheet` | ok | yes (git-sheet: "More" @ (768,1021) [534,990..1002,1051]) | 106 | 4400ms | — | [sheet-01.jpg](thread-settings-sheet/sheet-01.jpg), [sheet-02.jpg](thread-settings-sheet/sheet-02.jpg), [sheet-03.jpg](thread-settings-sheet/sheet-03.jpg), [sheet-04.jpg](thread-settings-sheet/sheet-04.jpg), [slow.mp4](thread-settings-sheet/slow.mp4), [raw.mp4](thread-settings-sheet/raw.mp4) |
| `dialog` | ok | yes ("Delete" @ (721,1507) [408,1449..1033,1565] -> cancelled via "Cancel" @ (609,1406) [500,1350..717,1461]) | 107 | 4450ms | — | [sheet-01.jpg](dialog/sheet-01.jpg), [sheet-02.jpg](dialog/sheet-02.jpg), [sheet-03.jpg](dialog/sheet-03.jpg), [sheet-04.jpg](dialog/sheet-04.jpg), [slow.mp4](dialog/slow.mp4), [raw.mp4](dialog/raw.mp4) |
| `toast` | ok | yes ("Settle thread" @ (361,1359) [48,1301..673,1417] -> "Undo" @ (907,1856) [791,1795..1022,1916]) | 118 | 4910ms | — | [sheet-01.jpg](toast/sheet-01.jpg), [sheet-02.jpg](toast/sheet-02.jpg), [sheet-03.jpg](toast/sheet-03.jpg), [sheet-04.jpg](toast/sheet-04.jpg), [slow.mp4](toast/slow.mp4), [raw.mp4](toast/raw.mp4) |
| `tab-switch` | ok | yes ("Chats" @ (175,2243) [53,2175..296,2310] <-> "GitHub" @ (418,2243) [296,2175..539,2310] <-> "Settings" @ (905,2243) [783,2175..1027,2310]) | 61 | 2520ms | — | [sheet-01.jpg](tab-switch/sheet-01.jpg), [sheet-02.jpg](tab-switch/sheet-02.jpg), [slow.mp4](tab-switch/slow.mp4), [raw.mp4](tab-switch/raw.mp4) |
| `push-pop` | ok | yes ("Make remote coding feel local ✦, 13m" @ (540,627) [26,512..1054,742]) | 118 | 4890ms | — | [sheet-01.jpg](push-pop/sheet-01.jpg), [sheet-02.jpg](push-pop/sheet-02.jpg), [sheet-03.jpg](push-pop/sheet-03.jpg), [sheet-04.jpg](push-pop/sheet-04.jpg), [slow.mp4](push-pop/slow.mp4), [raw.mp4](push-pop/raw.mp4) |
| `settings-scroll` | ok | yes ("Appearance" @ (540,955) [46,890..1034,1019]; "Haptic feedback" @ (913,1192) [829,1129..997,1255]; "Usage" @ (661,2243) [539,2175..783,2310]; "Tokens" @ (417,462) [295,399..539,525]; "Cost" @ (173,462) [51,399..295,525]) | 128 | 13940ms | — | [sheet-01.jpg](settings-scroll/sheet-01.jpg), [sheet-02.jpg](settings-scroll/sheet-02.jpg), [sheet-03.jpg](settings-scroll/sheet-03.jpg), [sheet-04.jpg](settings-scroll/sheet-04.jpg), [slow.mp4](settings-scroll/slow.mp4), [raw.mp4](settings-scroll/raw.mp4) |
| `idle-frames` | failed | yes — Idle repaint loop (> 10 frames/5s): thread-composer=305 | 305 | 70394ms | — | — |
