// Branded GlassCode v2.4.43 promo fixtures.
// Strict compliance: zero T3 Code/Connect/Tools branding, zero real hostnames, emails, or account data.

export const PROMO_PRIMARY_THREAD_ID = "liquid-glass-refraction";
export const PROMO_PRIMARY_THREAD_TITLE_PREFIX = "Tune AGSL rim dispersion";
export const PROMO_SECONDARY_THREAD_TITLE_PREFIX = "Desktop-style resizable tablet sidebar";

export const PROMO_PROJECT_FAVICONS = {
  "prism-ui": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs>
    <linearGradient id="p" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#67d4ff"/>
      <stop offset="55%" stop-color="#6e9bff"/>
      <stop offset="100%" stop-color="#9a7bff"/>
    </linearGradient>
  </defs>
  <rect width="64" height="64" rx="16" fill="#0b1020"/>
  <polygon points="32,12 52,48 12,48" fill="none" stroke="url(#p)" stroke-width="4" stroke-linejoin="round"/>
  <line x1="32" y1="12" x2="32" y2="48" stroke="#c8e3ff" stroke-width="2.4" stroke-opacity="0.7"/>
</svg>`,
  "aurora-engine": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs>
    <linearGradient id="a" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#8b5cf6"/>
      <stop offset="100%" stop-color="#2dd4bf"/>
    </linearGradient>
  </defs>
  <rect width="64" height="64" rx="16" fill="#111022"/>
  <path d="M12 42 C20 20, 30 20, 36 34 C42 46, 48 36, 52 20" fill="none" stroke="url(#a)" stroke-width="4.5" stroke-linecap="round"/>
  <circle cx="48" cy="20" r="3.5" fill="#5eead4"/>
</svg>`,
  "orbit-cli": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="16" fill="#0a161b"/>
  <circle cx="32" cy="32" r="16" fill="none" stroke="#34d399" stroke-width="3.2" stroke-opacity="0.45"/>
  <ellipse cx="32" cy="32" rx="22" ry="9" transform="rotate(-24 32 32)" fill="none" stroke="#38bdf8" stroke-width="3.2"/>
  <circle cx="32" cy="32" r="5" fill="#e2f8f5"/>
</svg>`,
};

export const PROMO_PROJECTS = [
  {
    id: "prism-ui",
    title: "prism-ui",
    directory: "prism-ui",
    repositoryUrl: "https://github.com/mika-studio/prism-ui.git",
    favicon: PROMO_PROJECT_FAVICONS["prism-ui"],
    description: "Android Liquid Glass AGSL shader primitives and Compose lens controls",
    language: "Kotlin",
    stars: 418,
  },
  {
    id: "aurora-engine",
    title: "aurora-engine",
    directory: "aurora-engine",
    repositoryUrl: "https://github.com/mika-studio/aurora-engine.git",
    favicon: PROMO_PROJECT_FAVICONS["aurora-engine"],
    description: "Adaptive split-pane workspace layouts and GPU compositor utilities",
    language: "TypeScript",
    stars: 274,
  },
  {
    id: "orbit-cli",
    title: "orbit-cli",
    directory: "orbit-cli",
    repositoryUrl: "https://github.com/mika-studio/orbit-cli.git",
    favicon: PROMO_PROJECT_FAVICONS["orbit-cli"],
    description: "Zero-config remote development sync and session multiplexer",
    language: "Rust",
    stars: 193,
  },
];

export const PROMO_ENVIRONMENTS = [
  {
    id: "studio",
    label: "studio",
    machine: "mac-studio",
    projectIds: ["prism-ui"],
  },
  {
    id: "workstation",
    label: "workstation",
    machine: "desktop",
    projectIds: ["aurora-engine"],
  },
  {
    id: "laptop",
    label: "laptop",
    machine: "laptop",
    projectIds: ["orbit-cli"],
  },
];

export const PROMO_THREADS = [
  {
    id: PROMO_PRIMARY_THREAD_ID,
    projectId: "prism-ui",
    title: "Tune AGSL rim dispersion for anchored menus",
    branch: "feat/agsl-edge-refraction",
    minutesAgo: 2,
    request:
      "Rebuild anchored menus so they morph directly out of their button with real-time AGSL edge refraction over the chat feed beneath.",
    response:
      "Anchored menus now spring directly from the trigger bounds with screen-locked backdrop sampling.\n\n- Submenus preserve continuous blur across transitions\n- Chromatic rim highlights stay crisp at rounded corners\n- In-window sheets sample live chat bubbles instead of wallpaper\n- Zero idle frame repaints when resting on a thread",
  },
  {
    id: "tablet-split-workspace",
    projectId: "aurora-engine",
    title: "Desktop-style resizable tablet sidebar",
    branch: "feat/resizable-sidebar",
    minutesAgo: 9,
    state: "approval",
    request:
      "Match desktop split headers on Android tablets, make the sidebar drag-resizable, and route GitHub and Usage sections into the left rail.",
    response:
      "Split headers now align across both panes with a continuous divider handle, and GitHub + Usage section switching lives cleanly in the sidebar. Ready for your review.",
  },
  {
    id: "glance-widget-preview",
    projectId: "prism-ui",
    title: "Home-screen Usage & Agents Glance widgets",
    branch: "feat/widget-live-preview",
    minutesAgo: 14,
    state: "working",
    request:
      "Support 1x1 to 4x4 grid sizes for Usage and Agents widgets, plus One UI long-press settings with an instant live preview.",
    response: null,
  },
  {
    id: "composer-spring-tune",
    projectId: "orbit-cli",
    title: "Smooth multi-line composer and IME tracking",
    branch: "perf/composer-spring",
    minutesAgo: 26,
    state: "plan",
    request:
      "Keep the floating glass composer locked to the Android keyboard and expand cleanly across wrapped lines without snapping.",
    response:
      "Proposed plan isolates draft height springs from text selection updates and syncs bottom inset frames monotonically with keyboard animation.",
  },
  {
    id: "liquid-switch-thumbs",
    projectId: "prism-ui",
    title: "Glisse press-and-drag switch & slider thumbs",
    branch: "feat/liquid-controls",
    minutesAgo: 48,
    request:
      "Add refracting lens thumbs to switches, segmented controls, and sliders with single-tick haptics on release.",
    response:
      "Switch, segmented, and slider thumbs now deform smoothly under press and drag with live backdrop magnification and clean spring settle.",
    snoozeMinutes: 90,
  },
  {
    id: "nav-pill-haptics",
    projectId: "prism-ui",
    title: "Sliding glass pill for bottom navigation",
    branch: "feat/sliding-nav-pill",
    minutesAgo: 185,
    settled: true,
    request: "Sync the floating bottom navigation pill with horizontal tab transitions.",
    response:
      "The native glass pill tracks tab switches in lockstep across Chats, GitHub, Usage, and Settings while refracting content sliding underneath.",
  },
  {
    id: "github-section-nav",
    projectId: "aurora-engine",
    title: "GitHub & Usage tablet section navigation",
    branch: "feat/tablet-sections",
    minutesAgo: 420,
    settled: true,
    request: "Keep dashboard sections one tap away in the tablet sidebar.",
    response:
      "Overview, Repositories, Starred, and Usage views (Cost, Tokens, Limits, System) now sit directly in the left split rail on wide screens.",
  },
  {
    id: "quota-ring-layout",
    projectId: "orbit-cli",
    title: "Compact quota rings for 1x1 & 2x2 widgets",
    branch: "feat/widget-rings",
    minutesAgo: 620,
    settled: true,
    request: "Scale ring typography cleanly across compact and expanded Glance cells.",
    response:
      "Layout classifier now adapts padding, arc thickness, and labels dynamically from 1x1 badges up to 4x4 multi-provider dashboards.",
  },
];

// Extra high-contrast turns on the primary hero thread so scrolling, header menus,
// composer expansion, and in-window sheets refract vivid bubbles, headings & code blocks.
export const PROMO_HERO_EXTRA_MESSAGES = [
  {
    id: "promo-u-1",
    threadId: PROMO_PRIMARY_THREAD_ID,
    role: "user",
    minutesAgo: 32,
    text: "Walk through how the AGSL lens shader computes rim refraction when a glass menu morphs open over code blocks.",
  },
  {
    id: "promo-a-1",
    threadId: PROMO_PRIMARY_THREAD_ID,
    role: "assistant",
    minutesAgo: 31,
    text: '## Live Backdrop Sampling\n\nEach floating surface binds its parent `content` scope RenderNode and applies a curved lens displacement around the rounded rim:\n\n```kotlin\nval shader = RuntimeShader(LIQUID_GLASS_AGSL)\nshader.setFloatUniform("uRadius", cornerRadiusPx)\nshader.setFloatUniform("uRefraction", 0.42f)\nshader.setFloatUniform("uDispersion", 0.16f)\nsetRenderEffect(RenderEffect.createRuntimeShaderEffect(shader, "backdrop"))\n```',
  },
  {
    id: "promo-u-2",
    threadId: PROMO_PRIMARY_THREAD_ID,
    role: "user",
    minutesAgo: 26,
    text: "What changed for in-window sheets and confirmation dialogs so they feel connected to the conversation underneath?",
  },
  {
    id: "promo-a-2",
    threadId: PROMO_PRIMARY_THREAD_ID,
    role: "assistant",
    minutesAgo: 25,
    text: 'Sheets and dialogs now render inside the active window hierarchy rather than detached OS popups:\n\n```diff\n- backdropChannel="wallpaper"\n+ backdropChannel="content"\n+ morphAnchor="triggerBounds"\n```\n\n1. Dragging a sheet between half and expanded detents refracts every chat bubble smoothly.\n2. Confirmation dialogs morph in place around their focal center with zero hard pop-in.',
  },
  {
    id: "promo-u-3",
    threadId: PROMO_PRIMARY_THREAD_ID,
    role: "user",
    minutesAgo: 19,
    text: "Verify the floating composer when typing four wrapped lines and toggling the model quick popover.",
  },
  {
    id: "promo-a-3",
    threadId: PROMO_PRIMARY_THREAD_ID,
    role: "assistant",
    minutesAgo: 18,
    text: "The composer container springs smoothly between one and four lines while keeping bottom chat messages refracted behind the pill:\n\n```ts\nexport function targetComposerHeight(contentPx: number, lineHeight: number) {\n  const minPx = lineHeight + 24;\n  const maxPx = lineHeight * 4 + 24;\n  return Math.min(maxPx, Math.max(minPx, contentPx + 24));\n}\n```",
  },
  {
    id: "promo-u-4",
    threadId: PROMO_PRIMARY_THREAD_ID,
    role: "user",
    minutesAgo: 11,
    text: "Awesome — how does the tablet split header behave while dragging the sidebar width handle?",
  },
  {
    id: "promo-a-4",
    threadId: PROMO_PRIMARY_THREAD_ID,
    role: "assistant",
    minutesAgo: 10,
    text: "Both panes share a single seamless top glass bar height, so dragging the divider glides the header seam, sidebar rows, and detail feed together in lockstep.\n\n- Continuous 1px specular divider across header and content\n- Dedicated sidebar section rail on **GitHub** and **Usage**\n- Cached stationary glass layers keep idle frames at **0**",
  },
];

export const PROMO_TERMINAL_BUFFER = [
  "\u001b[1;32m->\u001b[0m \u001b[1;36mprism-ui\u001b[0m \u001b[1;34mgit:(\u001b[1;35mfeat/agsl-edge-refraction\u001b[1;34m)\u001b[0m \u001b[1;33m*\u001b[0m ./gradlew :glass:testDebugUnitTest",
  "",
  "  \u001b[1;36m> Task :glass:compileDebugKotlin\u001b[0m \u001b[2mUP-TO-DATE\u001b[0m",
  "  \u001b[1;36m> Task :glass:testDebugUnitTest\u001b[0m",
  "",
  "  \u001b[32mPASS\u001b[0m  LensShaderTest > rimDispersionStaysClamped",
  "  \u001b[32mPASS\u001b[0m  AnchoredMenuMorphTest > preservesScreenLockedBackdrop",
  "  \u001b[32mPASS\u001b[0m  GlanceWidgetLayoutTest > adaptsFrom1x1To4x4Grid",
  "",
  "  \u001b[42;30m BUILD SUCCESSFUL \u001b[0m \u001b[2min 2s\u001b[0m",
  "",
  "\u001b[1;32m->\u001b[0m \u001b[1;36mprism-ui\u001b[0m \u001b[1;34mgit:(\u001b[1;35mfeat/agsl-edge-refraction\u001b[1;34m)\u001b[0m ",
].join("\r\n");

export const PROMO_WORKSPACE_FILES = {
  "prism-ui": {
    base: {
      "package.json": JSON.stringify(
        { name: "prism-ui", version: "2.4.43", private: true, scripts: { test: "vitest run" } },
        null,
        2,
      ),
      "src/lens/GlassLens.kt": `package dev.prismui.lens\n\nobject GlassLensConfig {\n  const val DEFAULT_BLUR_DP = 18f\n  const val DEFAULT_REFRACTION = 0.28f\n}\n`,
      "src/motion/MenuMorph.ts": `export interface MenuMorphSpec {\n  readonly damping: number;\n  readonly stiffness: number;\n}\n\nexport const MENU_MORPH: MenuMorphSpec = {\n  damping: 24,\n  stiffness: 340,\n};\n`,
    },
    dirty: {
      "src/lens/GlassLens.kt": `package dev.prismui.lens\n\nobject GlassLensConfig {\n  const val DEFAULT_BLUR_DP = 22f\n  const val DEFAULT_REFRACTION = 0.42f\n  const val RIM_DISPERSION = 0.16f\n}\n`,
      "src/motion/AnchoredSheet.tsx": `export interface AnchoredSheetDetents {\n  readonly half: number;\n  readonly expanded: number;\n  readonly backdropChannel: "content" | "wallpaper";\n}\n\nexport const DEFAULT_SHEET_DETENTS: AnchoredSheetDetents = {\n  half: 0.55,\n  expanded: 0.9,\n  backdropChannel: "content",\n};\n`,
    },
  },
  "aurora-engine": {
    base: {
      "README.md":
        "# aurora-engine\n\nAdaptive split-pane workspace layouts for Android tablets.\n",
      "src/sidebar.ts": `export const SIDEBAR_MIN_DP = 280;\nexport const SIDEBAR_MAX_DP = 460;\n`,
    },
    dirty: {},
  },
  "orbit-cli": {
    base: {
      "README.md": "# orbit-cli\n\nFast local and remote session tooling.\n",
      "src/main.rs": `fn main() {\n    println!("orbit ready");\n}\n`,
    },
    dirty: {},
  },
};

// Synthetic 30-day Claude transcript JSONL records so Usage -> Cost / Tokens render rich fictional charts.
export function buildSyntheticClaudeTranscriptJsonl(nowMs = Date.now()) {
  const lines = [];
  const models = [
    { id: "claude-sonnet-4-6", weight: 0.62, inRate: 3, outRate: 15 },
    { id: "claude-opus-4-6", weight: 0.25, inRate: 15, outRate: 75 },
    { id: "claude-haiku-4-5", weight: 0.13, inRate: 0.8, outRate: 4 },
  ];
  for (let dayOffset = 29; dayOffset >= 0; dayOffset -= 1) {
    const wave = 0.55 + 0.45 * Math.sin((dayOffset + 3) * 0.62) + (dayOffset % 5 === 0 ? 0.35 : 0);
    const sessionsToday = dayOffset === 0 ? 4 : 3;
    for (let s = 0; s < sessionsToday; s += 1) {
      const m = models[(dayOffset + s) % models.length];
      const ts = new Date(nowMs - dayOffset * 86_400_000 - (s + 1) * 3_600_000 * 2).toISOString();
      const inputTokens = Math.round((8_000 + s * 4_500) * wave);
      const cacheRead = Math.round((42_000 + s * 18_000) * wave);
      const cacheCreate = Math.round((6_000 + s * 2_200) * wave);
      const outputTokens = Math.round((4_200 + s * 1_900) * wave);
      const costUsd = Number(
        (
          (inputTokens * m.inRate +
            cacheRead * (m.inRate * 0.1) +
            cacheCreate * (m.inRate * 1.25) +
            outputTokens * m.outRate) /
          1_000_000
        ).toFixed(4),
      );
      lines.push(
        JSON.stringify({
          type: "assistant",
          timestamp: ts,
          sessionId: `promo-session-${dayOffset}-${s}`,
          requestId: `req-${dayOffset}-${s}`,
          costUSD: costUsd,
          message: {
            id: `msg-${dayOffset}-${s}`,
            model: m.id,
            usage: {
              input_tokens: inputTokens,
              cache_read_input_tokens: cacheRead,
              cache_creation_input_tokens: cacheCreate,
              output_tokens: outputTokens,
            },
          },
        }),
      );
    }
  }
  return `${lines.join("\n")}\n`;
}

// Synthetic HTTP quota response matching packages/contracts HttpQuotaResponse v1.
export function buildSyntheticQuotaResponse(nowMs = Date.now()) {
  const iso = (deltaMs) => new Date(nowMs + deltaMs).toISOString();
  return {
    version: 1,
    accounts: [
      {
        id: "claude-studio",
        label: "Claude",
        providerInstanceId: "claudeAgent",
        windows: [
          {
            id: "session",
            kind: "session",
            label: "Session",
            usedPercent: 26,
            resetsAt: iso(2 * 3_600_000 + 18 * 60_000),
          },
          {
            id: "weekly",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 38,
            resetsAt: iso(3 * 86_400_000 + 4 * 3_600_000),
          },
        ],
      },
      {
        id: "antigravity-studio",
        label: "Antigravity",
        providerInstanceId: "antigravity",
        windows: [
          {
            id: "session",
            kind: "session",
            label: "Session",
            usedPercent: 14,
            resetsAt: iso(4 * 3_600_000 + 10 * 60_000),
          },
          {
            id: "weekly",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 29,
            resetsAt: iso(5 * 86_400_000 + 2 * 3_600_000),
          },
        ],
      },
      {
        id: "codex-studio",
        label: "Codex",
        providerInstanceId: "codex",
        windows: [
          {
            id: "session",
            kind: "session",
            label: "Session",
            usedPercent: 19,
            resetsAt: iso(3 * 3_600_000 + 42 * 60_000),
          },
          {
            id: "weekly",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 34,
            resetsAt: iso(4 * 86_400_000 + 6 * 3_600_000),
          },
        ],
      },
    ],
  };
}

// Synthetic Android Glance widget snapshots matching WidgetStore.kt (`glasscode_android_widgets_v2`).
export function buildSyntheticWidgetSnapshots(nowMs = Date.now()) {
  const usageSnapshot = {
    checkedAt: nowMs,
    publishedAt: nowMs,
    url: "glasscode://usage?tab=limits",
    text: {
      usageTitle: "Usage",
      updated: "Updated {time}",
      resetsIn: "resets in {duration}",
      resetsAt: "resets {time}",
      refresh: "Tap to refresh",
      left: "left",
      used: "used",
      tapToConnect: "Tap to open GlassCode",
      noLimits: "No subscription limits available.",
    },
    providers: [
      {
        driver: "claudeAgent",
        name: "Claude",
        colors: { light: "#D97757", dark: "#E58B6A" },
        detail: "",
        expiresAt: nowMs + 6 * 3_600_000,
        totalWindows: 2,
        windows: [
          {
            kind: "session",
            label: "Session",
            remaining: 74,
            reset: "2h 18m",
            accounts: [
              {
                name: "Studio",
                color: "#E58B6A",
                remaining: 74,
                refill: 0,
                resetsAt: nowMs + 2 * 3_600_000 + 18 * 60_000,
                reset: "2h 18m",
                durationMs: 5 * 3_600_000,
              },
            ],
          },
          {
            kind: "weekly",
            label: "Weekly",
            remaining: 62,
            reset: "3d 4h",
            accounts: [
              {
                name: "Studio",
                color: "#E58B6A",
                remaining: 62,
                refill: 0,
                resetsAt: nowMs + 3 * 86_400_000 + 4 * 3_600_000,
                reset: "3d 4h",
                durationMs: 7 * 86_400_000,
              },
            ],
          },
        ],
      },
      {
        driver: "antigravity",
        name: "Antigravity",
        colors: { light: "#7C6AE6", dark: "#9B8BFF" },
        detail: "",
        expiresAt: nowMs + 6 * 3_600_000,
        totalWindows: 2,
        windows: [
          {
            kind: "session",
            label: "Session",
            remaining: 86,
            reset: "4h 10m",
            accounts: [
              {
                name: "Studio",
                color: "#9B8BFF",
                remaining: 86,
                refill: 0,
                resetsAt: nowMs + 4 * 3_600_000 + 10 * 60_000,
                reset: "4h 10m",
                durationMs: 5 * 3_600_000,
              },
            ],
          },
          {
            kind: "weekly",
            label: "Weekly",
            remaining: 71,
            reset: "5d 2h",
            accounts: [
              {
                name: "Studio",
                color: "#9B8BFF",
                remaining: 71,
                refill: 0,
                resetsAt: nowMs + 5 * 86_400_000 + 2 * 3_600_000,
                reset: "5d 2h",
                durationMs: 7 * 86_400_000,
              },
            ],
          },
        ],
      },
      {
        driver: "codex",
        name: "Codex",
        colors: { light: "#3B82F6", dark: "#6E9BFF" },
        detail: "",
        expiresAt: nowMs + 6 * 3_600_000,
        totalWindows: 2,
        windows: [
          {
            kind: "session",
            label: "Session",
            remaining: 81,
            reset: "3h 42m",
            accounts: [
              {
                name: "Studio",
                color: "#6E9BFF",
                remaining: 81,
                refill: 0,
                resetsAt: nowMs + 3 * 3_600_000 + 42 * 60_000,
                reset: "3h 42m",
                durationMs: 5 * 3_600_000,
              },
            ],
          },
          {
            kind: "weekly",
            label: "Weekly",
            remaining: 66,
            reset: "4d 6h",
            accounts: [
              {
                name: "Studio",
                color: "#6E9BFF",
                remaining: 66,
                refill: 0,
                resetsAt: nowMs + 4 * 86_400_000 + 6 * 3_600_000,
                reset: "4d 6h",
                durationMs: 7 * 86_400_000,
              },
            ],
          },
        ],
      },
    ],
  };

  const agentsSnapshot = {
    openUrls: { app: "glasscode://" },
    publishedAt: nowMs,
    staleAt: nowMs + 2 * 3_600_000,
    counts: { needsYou: 1, working: 2, done: 1, failed: 0 },
    chips: { needsYou: "1", working: "2" },
    totalRows: 4,
    text: {
      title: "Agents",
      updated: "Updated {time}",
      outOfDate: "Out of date",
      noActiveAgents: "No active agents",
      emptyHint: "Active coding runs appear here",
      moreCount: { 1: "+1 more", 2: "+2 more" },
    },
    rows: [
      {
        id: "promo-row-1",
        environmentId: "workstation",
        environmentLabel: "workstation",
        threadId: "tablet-split-workspace",
        projectKey: "workstation:aurora-engine",
        projectTitle: "aurora-engine",
        threadTitle: "Desktop-style resizable sidebar",
        phase: "waiting_for_approval",
        status: "Needs approval",
        model: "claude-sonnet-4-6",
        provider: "claudeAgent",
        updatedAtMs: nowMs - 2 * 60_000,
        relativeTime: "2m ago",
        deepLink: "/threads/workstation/tablet-split-workspace",
        launchUrl: "glasscode://threads/workstation/tablet-split-workspace",
      },
      {
        id: "promo-row-2",
        environmentId: "studio",
        environmentLabel: "studio",
        threadId: "glance-widget-preview",
        projectKey: "studio:prism-ui",
        projectTitle: "prism-ui",
        threadTitle: "Glance widget live preview",
        phase: "running",
        status: "Working",
        model: "gemini-4-neon",
        provider: "antigravity",
        updatedAtMs: nowMs - 4 * 60_000,
        relativeTime: "4m ago",
        deepLink: "/threads/studio/glance-widget-preview",
        launchUrl: "glasscode://threads/studio/glance-widget-preview",
      },
      {
        id: "promo-row-3",
        environmentId: "studio",
        environmentLabel: "studio",
        threadId: PROMO_PRIMARY_THREAD_ID,
        projectKey: "studio:prism-ui",
        projectTitle: "prism-ui",
        threadTitle: "AGSL rim dispersion shader",
        phase: "running",
        status: "Working",
        model: "gpt-5.4",
        provider: "codex",
        updatedAtMs: nowMs - 6 * 60_000,
        relativeTime: "6m ago",
        deepLink: `/threads/studio/${PROMO_PRIMARY_THREAD_ID}`,
        launchUrl: `glasscode://threads/studio/${PROMO_PRIMARY_THREAD_ID}`,
      },
      {
        id: "promo-row-4",
        environmentId: "laptop",
        environmentLabel: "laptop",
        threadId: "composer-spring-tune",
        projectKey: "laptop:orbit-cli",
        projectTitle: "orbit-cli",
        threadTitle: "Composer spring & IME sync",
        phase: "completed",
        status: "Done",
        model: "claude-sonnet-4-6",
        provider: "claudeAgent",
        updatedAtMs: nowMs - 14 * 60_000,
        relativeTime: "14m ago",
        deepLink: "/threads/laptop/composer-spring-tune",
        launchUrl: "glasscode://threads/laptop/composer-spring-tune",
      },
    ],
  };

  return { usageSnapshot, agentsSnapshot };
}
