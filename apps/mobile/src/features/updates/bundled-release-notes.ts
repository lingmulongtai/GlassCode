import { glassCodeReleaseTagPageUrl, type GitHubReleaseNotes } from "./github-apk-updates";
import { normalizeReleaseVersion } from "./release-notes";

export const BUNDLED_RELEASE_NOTES: Readonly<Record<string, string>> = {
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
