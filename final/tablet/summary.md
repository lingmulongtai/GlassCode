# Android Liquid Glass Motion Capture

- **Ref:** `HEAD` (`d5b83bdf44`)
- **Device:** `emulator-5554` (2560×1600, ABI `x86_64`, tablet mode)
- **Appearance / Theme:** `dark` / `t3-code`
- **Generated:** `2026-12-14T12:30:33.325Z`

## Glass Shader & Crash Audit

PASS — 0 AGSL lens shader compile errors and 0 fatal crashes (2 matched glass/runtime log lines in [logcat-glass.txt](logcat-glass.txt)).

## Scenarios

| Scenario | Status | Target Found | Frames | Duration | Jank (gfxinfo) | Artifacts |
| --- | --- | --- | ---: | ---: | --- | --- |
| `feed-scroll` | ok | yes ("android.widget.ScrollView" @ (380,768) [8,0..752,1536]) | 55 | 2370ms | 17.4% (15/86), p90 65ms / p99 150ms | [sheet-01.jpg](feed-scroll/sheet-01.jpg), [sheet-02.jpg](feed-scroll/sheet-02.jpg), [slow.mp4](feed-scroll/slow.mp4), [raw.mp4](feed-scroll/raw.mp4) |
| `thread-settings-sheet` | ok | yes (git-sheet: "Branches & worktrees" @ (2053,867) [1651,844..2455,890]) | 127 | 5800ms | — | [sheet-01.jpg](thread-settings-sheet/sheet-01.jpg), [sheet-02.jpg](thread-settings-sheet/sheet-02.jpg), [sheet-03.jpg](thread-settings-sheet/sheet-03.jpg), [sheet-04.jpg](thread-settings-sheet/sheet-04.jpg), [slow.mp4](thread-settings-sheet/slow.mp4), [raw.mp4](thread-settings-sheet/raw.mp4) |
| `dialog` | ok | yes ("Delete" @ (2286,1135) [2048,1091..2524,1179] -> cancelled via "Cancel" @ (1533,937) [1451,895..1615,979]) | 103 | 4340ms | — | [sheet-01.jpg](dialog/sheet-01.jpg), [sheet-02.jpg](dialog/sheet-02.jpg), [sheet-03.jpg](dialog/sheet-03.jpg), [slow.mp4](dialog/slow.mp4), [raw.mp4](dialog/raw.mp4) |
| `tab-switch` | ok | yes ("Chats" @ (128,1464) [44,1412..212,1516] <-> "GitHub" @ (296,1464) [212,1412..380,1516] <-> "Settings" @ (632,1464) [548,1412..716,1516]) | 82 | 3910ms | — | [sheet-01.jpg](tab-switch/sheet-01.jpg), [sheet-02.jpg](tab-switch/sheet-02.jpg), [sheet-03.jpg](tab-switch/sheet-03.jpg), [slow.mp4](tab-switch/slow.mp4), [raw.mp4](tab-switch/raw.mp4) |
| `push-pop` | ok | yes ("Make remote coding feel local ✦, 11m" @ (380,451) [28,361..732,541]) | 128 | 6550ms | — | [sheet-01.jpg](push-pop/sheet-01.jpg), [sheet-02.jpg](push-pop/sheet-02.jpg), [sheet-03.jpg](push-pop/sheet-03.jpg), [slow.mp4](push-pop/slow.mp4), [raw.mp4](push-pop/raw.mp4) |
