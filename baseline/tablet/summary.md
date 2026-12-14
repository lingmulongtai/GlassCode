# Android Liquid Glass Motion Capture

- **Ref:** `t3/mobile-motion-capture-harness` (`944dc61e72`)
- **Device:** `emulator-5554` (2560×1600, ABI `x86_64`, tablet mode)
- **Appearance / Theme:** `dark` / `t3-code`
- **Generated:** `2026-12-14T00:59:04.605Z`

## Glass Shader & Crash Audit

PASS — 0 AGSL lens shader compile errors and 0 fatal crashes (8 matched glass/runtime log lines in [logcat-glass.txt](logcat-glass.txt)).

## Scenarios

| Scenario | Status | Target Found | Frames | Duration | Jank (gfxinfo) | Artifacts |
| --- | --- | --- | ---: | ---: | --- | --- |
| `feed-scroll` | ok | yes ("android.widget.ScrollView" @ (380,768) [8,0..752,1536]) | 67 | 3140ms | 84.9% (45/53), p90 105ms / p99 150ms | [sheet-01.jpg](feed-scroll/sheet-01.jpg), [sheet-02.jpg](feed-scroll/sheet-02.jpg), [slow.mp4](feed-scroll/slow.mp4), [raw.mp4](feed-scroll/raw.mp4) |
| `tab-switch` | ok | yes ("Chats" @ (125,1464) [40,1412..210,1516] <-> "GitHub" @ (295,1464) [210,1412..380,1516] <-> "Settings" @ (635,1464) [550,1412..720,1516]) | 68 | 2820ms | — | [sheet-01.jpg](tab-switch/sheet-01.jpg), [sheet-02.jpg](tab-switch/sheet-02.jpg), [sheet-03.jpg](tab-switch/sheet-03.jpg), [slow.mp4](tab-switch/slow.mp4), [raw.mp4](tab-switch/raw.mp4) |
| `push-pop` | ok | yes ("Make remote coding feel local ✦, 10m" @ (380,451) [28,361..732,541]) | 127 | 5410ms | — | [sheet-01.jpg](push-pop/sheet-01.jpg), [sheet-02.jpg](push-pop/sheet-02.jpg), [sheet-03.jpg](push-pop/sheet-03.jpg), [slow.mp4](push-pop/slow.mp4), [raw.mp4](push-pop/raw.mp4) |
