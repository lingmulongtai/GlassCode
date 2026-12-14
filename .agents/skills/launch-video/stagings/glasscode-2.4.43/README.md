# GlassCode v2.4.43 Android Promo Staging

Reusable staging, capture, and rendering pipeline for the GlassCode `v2.4.43` Android release promo kit.

## Components

- `fixtures.mjs` — Branded fictional environments (`studio`, `workstation`, `laptop`), projects (`prism-ui`, `aurora-engine`, `orbit-cli` with custom SVG favicons), threads, synthetic 30-day Claude usage logs, HTTP quota mock payload, and Android Glance widget snapshots. Zero T3 branding or real account data.
- `mock-github-preload.mjs` — Isolated `NODE_OPTIONS` preload loaded only by promo fixture servers to answer `api.github.com` requests with fictional `@glass-demo` data.
- `serve.mjs` — Boots the 3 isolated environments + local HTTP quota server with isolated `HOME`/`USERPROFILE`/`CLAUDE_CONFIG_DIR`/`GH_CONFIG_DIR`.
- `build-apk.mjs` — Builds the Android `x86_64` debug APK with `applicationIdSuffix .promo` (CMake 3.31.6 + Windows short-path relocation + stripped `JAVA_TOOL_OPTIONS`).
- `capture-promo.mjs` — Drives the Android emulator via a T3 Code bound `agent-device` CLI to capture screenshots and raw + 2× slow-motion clips across phone, landscape tablet (`2560x1600 @ 320dpi`), and home-screen widgets, then resets `wm size`/`wm density`. Supports `--mode test|full`, `--skip-install`, and `--reuse-stage` (reuses migrated SQLite/git staging for fast retakes).
- `templates/x-card.html` & `render-cards.mjs` — Renders 5 X promo cards in both `1600x900` (16:9) and `1080x1350` (4:5) using generic dark-titanium Android phone & tablet frames.
- `video-geometry.mjs`, `templates/story.html`, `build-video-spec.mjs`, & `render-video.mjs` — Builds and composites 30 fps H.264 launch videos with in-screen punch-in zooms, fixed safe-area captions, direct phone/tablet cross-dissolves, rounded screen masks, punch-hole camera overlays, and the GlassCode `v2.4.43` outro across `1920x1080` (16:9), `1080x1350` (4:5), and `1080x1920` (9:16).
- `write-index.mjs` & `audit-promo.mjs` — Generates `library/INDEX.md` and verifies size, shader health, branding, and privacy constraints.
- `publish-promo-branch.mjs` — Stages and publishes the orphan `glass/promo` preview branch with only the 10 X JPEGs, 3 preview MP4s (<40 MB each), and `INDEX.md`.
