# Android Liquid Glass Motion Capture

- **Ref:** `HEAD` (`d5b83bdf44`)
- **Device:** `emulator-5554` (1080×2400, ABI `x86_64`)
- **Appearance / Theme:** `dark` / `t3-code`
- **Generated:** `2026-12-14T12:22:20.661Z`

## Glass Shader & Crash Audit

PASS — 0 AGSL lens shader compile errors and 0 fatal crashes (4 matched glass/runtime log lines in [logcat-glass.txt](logcat-glass.txt)).

## Idle Frame Repaint Audit

PASS — All measured idle screens rendered <= 10 frames over 5s without input.

| Screen | Status | Total Frames (5s) | Threshold | Verdict |
| --- | --- | ---: | ---: | --- |
| `thread-composer` | ok | 0 | <= 10 | PASS |
| `settings-appearance-switches` | ok | 0 | <= 10 | PASS |
| `settings-usage-segmented` | ok | 0 | <= 10 | PASS |
| `home-floating-nav` | ok | 0 | <= 10 | PASS |

## Scenarios

| Scenario | Status | Target Found | Frames | Duration | Jank (gfxinfo) | Artifacts |
| --- | --- | --- | ---: | ---: | --- | --- |
| `feed-scroll` | ok | yes ("android.widget.ScrollView" @ (540,1200) [0,0..1080,2400]) | 41 | 1700ms | 22.9% (19/83), p90 69ms / p99 150ms | [sheet-01.jpg](feed-scroll/sheet-01.jpg), [sheet-02.jpg](feed-scroll/sheet-02.jpg), [slow.mp4](feed-scroll/slow.mp4), [raw.mp4](feed-scroll/raw.mp4) |
| `composer-expand` | ok | yes ("Ask anything" @ (480,2259) [159,2211..801,2306]) | 128 | 15620ms | 64.8% (186/287), p90 48ms / p99 85ms | [sheet-01.jpg](composer-expand/sheet-01.jpg), [sheet-02.jpg](composer-expand/sheet-02.jpg), [sheet-03.jpg](composer-expand/sheet-03.jpg), [sheet-04.jpg](composer-expand/sheet-04.jpg), [slow.mp4](composer-expand/slow.mp4), [raw.mp4](composer-expand/raw.mp4) |
| `keyboard` | ok | yes ("Ask anything" @ (480,2259) [159,2211..801,2306]) | 55 | 2400ms | — | [sheet-01.jpg](keyboard/sheet-01.jpg), [sheet-02.jpg](keyboard/sheet-02.jpg), [slow.mp4](keyboard/slow.mp4), [raw.mp4](keyboard/raw.mp4) |
| `model-picker` | ok | yes ("Model and reasoning settings, gpt-5.4" @ (872,2258) [810,2200..933,2315] -> "gpt-5.4" @ (526,1554) [225,1529..827,1579]) | 109 | 4530ms | — | [sheet-01.jpg](model-picker/sheet-01.jpg), [sheet-02.jpg](model-picker/sheet-02.jpg), [sheet-03.jpg](model-picker/sheet-03.jpg), [sheet-04.jpg](model-picker/sheet-04.jpg), [slow.mp4](model-picker/slow.mp4), [raw.mp4](model-picker/raw.mp4) |
| `header-menu` | ok | yes ("More actions" @ (986,241) [923,178..1049,304] -> "Snooze" @ (721,1233) [408,1175..1033,1291]) | 120 | 4990ms | — | [sheet-01.jpg](header-menu/sheet-01.jpg), [sheet-02.jpg](header-menu/sheet-02.jpg), [sheet-03.jpg](header-menu/sheet-03.jpg), [sheet-04.jpg](header-menu/sheet-04.jpg), [slow.mp4](header-menu/slow.mp4), [raw.mp4](header-menu/raw.mp4) |
| `thread-settings-sheet` | ok | yes (git-sheet: "More" @ (768,1021) [534,990..1002,1051]) | 113 | 4690ms | — | [sheet-01.jpg](thread-settings-sheet/sheet-01.jpg), [sheet-02.jpg](thread-settings-sheet/sheet-02.jpg), [sheet-03.jpg](thread-settings-sheet/sheet-03.jpg), [sheet-04.jpg](thread-settings-sheet/sheet-04.jpg), [slow.mp4](thread-settings-sheet/slow.mp4), [raw.mp4](thread-settings-sheet/raw.mp4) |
| `dialog` | ok | yes ("Delete" @ (721,1507) [408,1449..1033,1565] -> cancelled via "Cancel" @ (609,1406) [500,1350..717,1461]) | 100 | 4160ms | — | [sheet-01.jpg](dialog/sheet-01.jpg), [sheet-02.jpg](dialog/sheet-02.jpg), [sheet-03.jpg](dialog/sheet-03.jpg), [sheet-04.jpg](dialog/sheet-04.jpg), [slow.mp4](dialog/slow.mp4), [raw.mp4](dialog/raw.mp4) |
| `toast` | ok | yes ("Settle thread" @ (361,1359) [48,1301..673,1417] -> "Undo" @ (907,1856) [791,1795..1022,1916]) | 124 | 5270ms | — | [sheet-01.jpg](toast/sheet-01.jpg), [sheet-02.jpg](toast/sheet-02.jpg), [sheet-03.jpg](toast/sheet-03.jpg), [sheet-04.jpg](toast/sheet-04.jpg), [slow.mp4](toast/slow.mp4), [raw.mp4](toast/raw.mp4) |
| `tab-switch` | ok | yes ("Chats" @ (179,2243) [58,2175..299,2310] <-> "GitHub" @ (420,2243) [299,2175..540,2310] <-> "Settings" @ (902,2243) [781,2175..1022,2310]) | 74 | 3080ms | — | [sheet-01.jpg](tab-switch/sheet-01.jpg), [sheet-02.jpg](tab-switch/sheet-02.jpg), [slow.mp4](tab-switch/slow.mp4), [raw.mp4](tab-switch/raw.mp4) |
| `push-pop` | ok | yes ("Make remote coding feel local ✦, 12m" @ (540,627) [26,512..1054,742]) | 114 | 4730ms | — | [sheet-01.jpg](push-pop/sheet-01.jpg), [sheet-02.jpg](push-pop/sheet-02.jpg), [sheet-03.jpg](push-pop/sheet-03.jpg), [sheet-04.jpg](push-pop/sheet-04.jpg), [slow.mp4](push-pop/slow.mp4), [raw.mp4](push-pop/raw.mp4) |
| `settings-scroll` | ok | yes ("Appearance" @ (540,955) [46,890..1034,1019]; "Haptic feedback" @ (913,1192) [829,1129..997,1255]; "Usage" @ (661,2243) [540,2175..781,2310]; "Tokens" @ (417,462) [295,399..539,525]; "Cost" @ (173,462) [51,399..295,525]) | 128 | 18830ms | — | [sheet-01.jpg](settings-scroll/sheet-01.jpg), [sheet-02.jpg](settings-scroll/sheet-02.jpg), [sheet-03.jpg](settings-scroll/sheet-03.jpg), [sheet-04.jpg](settings-scroll/sheet-04.jpg), [slow.mp4](settings-scroll/slow.mp4), [raw.mp4](settings-scroll/raw.mp4) |
| `idle-frames` | ok | yes (thread-composer=0, settings-appearance-switches=0, settings-usage-segmented=0, home-floating-nav=0) | 0 | 70106ms | — | — |
