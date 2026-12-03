import type { AppSymbolName } from "../../components/ui/AppSymbol";

export type GitHubTechCategory = "language" | "framework" | "tool" | "platform";

export interface GitHubTechStyle {
  readonly color: string;
  readonly monogram: string;
  readonly symbol?: AppSymbolName;
  readonly category: GitHubTechCategory;
}

const TECH_STYLE_ENTRIES: ReadonlyArray<readonly [string, GitHubTechStyle]> = [
  [
    "typescript",
    {
      color: "#3178C6",
      monogram: "TS",
      symbol: "chevron.left.forwardslash.chevron.right",
      category: "language",
    },
  ],
  ["ts", { color: "#3178C6", monogram: "TS", category: "language" }],
  [
    "javascript",
    {
      color: "#F7DF1E",
      monogram: "JS",
      symbol: "bolt.circle",
      category: "language",
    },
  ],
  ["js", { color: "#F7DF1E", monogram: "JS", category: "language" }],
  [
    "python",
    {
      color: "#3776AB",
      monogram: "PY",
      symbol: "terminal",
      category: "language",
    },
  ],
  ["rust", { color: "#DEA584", monogram: "RS", symbol: "hammer", category: "language" }],
  ["go", { color: "#00ADD8", monogram: "GO", category: "language" }],
  ["golang", { color: "#00ADD8", monogram: "GO", category: "language" }],
  ["kotlin", { color: "#A97BFF", monogram: "KT", category: "language" }],
  ["swift", { color: "#F05138", monogram: "SW", symbol: "iphone", category: "language" }],
  ["java", { color: "#ED8B00", monogram: "JV", category: "language" }],
  ["c", { color: "#A8B9CC", monogram: "C", category: "language" }],
  ["cpp", { color: "#00599C", monogram: "C+", category: "language" }],
  ["cplusplus", { color: "#00599C", monogram: "C+", category: "language" }],
  ["csharp", { color: "#512BD4", monogram: "C#", category: "language" }],
  ["ruby", { color: "#CC342D", monogram: "RB", category: "language" }],
  ["php", { color: "#777BB4", monogram: "PHP", category: "language" }],
  ["shell", { color: "#4EAA25", monogram: "SH", symbol: "terminal", category: "language" }],
  ["bash", { color: "#4EAA25", monogram: "SH", symbol: "terminal", category: "language" }],
  ["zsh", { color: "#4EAA25", monogram: "ZSH", symbol: "terminal", category: "language" }],
  [
    "powershell",
    {
      color: "#5391FE",
      monogram: "PS",
      symbol: "terminal",
      category: "language",
    },
  ],
  ["html", { color: "#E34F26", monogram: "HT", symbol: "globe", category: "language" }],
  ["css", { color: "#38BDF8", monogram: "CSS", symbol: "paintbrush", category: "language" }],
  [
    "tailwindcss",
    {
      color: "#38BDF8",
      monogram: "TW",
      symbol: "paintbrush",
      category: "framework",
    },
  ],
  [
    "tailwind",
    {
      color: "#38BDF8",
      monogram: "TW",
      symbol: "paintbrush",
      category: "framework",
    },
  ],
  ["scss", { color: "#CF649A", monogram: "SC", symbol: "paintbrush", category: "language" }],
  ["sass", { color: "#CF649A", monogram: "SC", symbol: "paintbrush", category: "language" }],
  ["dart", { color: "#00B4AB", monogram: "DT", category: "language" }],
  ["zig", { color: "#F7A41D", monogram: "ZG", category: "language" }],
  ["lua", { color: "#5A67D8", monogram: "LUA", category: "language" }],
  ["sql", { color: "#E38C00", monogram: "SQL", symbol: "internaldrive", category: "language" }],
  ["glsl", { color: "#8B5CF6", monogram: "GL", symbol: "paintbrush", category: "language" }],
  ["wgsl", { color: "#8B5CF6", monogram: "WG", symbol: "paintbrush", category: "language" }],
  ["hlsl", { color: "#8B5CF6", monogram: "HL", symbol: "paintbrush", category: "language" }],
  [
    "shaderlab",
    {
      color: "#8B5CF6",
      monogram: "SHD",
      symbol: "paintbrush",
      category: "language",
    },
  ],
  [
    "jupyternotebook",
    {
      color: "#F37626",
      monogram: "NB",
      symbol: "flask",
      category: "language",
    },
  ],
  ["markdown", { color: "#94A3B8", monogram: "MD", category: "language" }],
  ["mdx", { color: "#F9AC00", monogram: "MDX", category: "language" }],
  ["vue", { color: "#41B883", monogram: "VUE", symbol: "globe", category: "framework" }],
  ["svelte", { color: "#FF3E00", monogram: "SV", symbol: "globe", category: "framework" }],
  ["astro", { color: "#FF5D01", monogram: "AS", symbol: "globe", category: "framework" }],
  ["react", { color: "#61DAFB", monogram: "RCT", category: "framework" }],
  [
    "reactnative",
    {
      color: "#61DAFB",
      monogram: "RN",
      symbol: "iphone",
      category: "framework",
    },
  ],
  ["nextjs", { color: "#A3A3A3", monogram: "NX", symbol: "globe", category: "framework" }],
  ["expo", { color: "#818CF8", monogram: "EX", symbol: "iphone", category: "framework" }],
  [
    "electron",
    {
      color: "#47848F",
      monogram: "EL",
      symbol: "desktopcomputer",
      category: "framework",
    },
  ],
  [
    "nodejs",
    {
      color: "#5FA04E",
      monogram: "ND",
      symbol: "server.rack",
      category: "platform",
    },
  ],
  ["node", { color: "#5FA04E", monogram: "ND", symbol: "server.rack", category: "platform" }],
  ["bun", { color: "#F472B6", monogram: "BUN", symbol: "bolt.circle", category: "platform" }],
  ["deno", { color: "#34D399", monogram: "DN", symbol: "bolt.circle", category: "platform" }],
  ["vite", { color: "#A855F7", monogram: "VT", symbol: "bolt.circle", category: "tool" }],
  ["threejs", { color: "#22D3EE", monogram: "3D", symbol: "cube", category: "framework" }],
  ["webgl", { color: "#22D3EE", monogram: "WGL", symbol: "cube", category: "platform" }],
  ["webgpu", { color: "#38BDF8", monogram: "GPU", symbol: "cube", category: "platform" }],
  ["docker", { color: "#2496ED", monogram: "DK", symbol: "cube", category: "tool" }],
  [
    "kubernetes",
    {
      color: "#326CE5",
      monogram: "K8S",
      symbol: "cloud",
      category: "platform",
    },
  ],
  ["aws", { color: "#F59E0B", monogram: "AWS", symbol: "cloud", category: "platform" }],
  ["gcp", { color: "#4285F4", monogram: "GCP", symbol: "cloud", category: "platform" }],
  ["azure", { color: "#0078D4", monogram: "AZ", symbol: "cloud", category: "platform" }],
  [
    "cloudflare",
    {
      color: "#F38020",
      monogram: "CF",
      symbol: "cloud",
      category: "platform",
    },
  ],
  ["vercel", { color: "#94A3B8", monogram: "VC", symbol: "cloud", category: "platform" }],
  [
    "postgresql",
    {
      color: "#336791",
      monogram: "PG",
      symbol: "internaldrive",
      category: "tool",
    },
  ],
  [
    "postgres",
    {
      color: "#336791",
      monogram: "PG",
      symbol: "internaldrive",
      category: "tool",
    },
  ],
  ["mysql", { color: "#00758F", monogram: "MY", symbol: "internaldrive", category: "tool" }],
  ["sqlite", { color: "#0EA5E9", monogram: "SQL", symbol: "internaldrive", category: "tool" }],
  ["redis", { color: "#EF4444", monogram: "RDS", symbol: "internaldrive", category: "tool" }],
  [
    "supabase",
    {
      color: "#3ECF8E",
      monogram: "SB",
      symbol: "internaldrive",
      category: "platform",
    },
  ],
  [
    "firebase",
    {
      color: "#FFCA28",
      monogram: "FB",
      symbol: "internaldrive",
      category: "platform",
    },
  ],
  ["graphql", { color: "#E10098", monogram: "GQL", category: "tool" }],
  ["effect", { color: "#818CF8", monogram: "FX", symbol: "bolt.circle", category: "framework" }],
  ["git", { color: "#F05032", monogram: "GIT", symbol: "hammer", category: "tool" }],
  [
    "githubactions",
    {
      color: "#2088FF",
      monogram: "GHA",
      symbol: "hammer",
      category: "tool",
    },
  ],
  ["android", { color: "#3DDC84", monogram: "AND", symbol: "iphone", category: "platform" }],
  ["ios", { color: "#60A5FA", monogram: "IOS", symbol: "iphone", category: "platform" }],
  ["apple", { color: "#94A3B8", monogram: "APL", symbol: "iphone", category: "platform" }],
  ["linux", { color: "#FCC624", monogram: "LNX", symbol: "terminal", category: "platform" }],
  ["pytorch", { color: "#EE4C2C", monogram: "PT", symbol: "brain", category: "framework" }],
  ["tensorflow", { color: "#FF6F00", monogram: "TF", symbol: "brain", category: "framework" }],
  ["openai", { color: "#10A37F", monogram: "AI", symbol: "brain", category: "platform" }],
  ["anthropic", { color: "#D97757", monogram: "CL", symbol: "brain", category: "platform" }],
  ["flutter", { color: "#54C5F8", monogram: "FL", symbol: "iphone", category: "framework" }],
  ["viteplus", { color: "#A855F7", monogram: "VP", symbol: "bolt.circle", category: "tool" }],
];

const TECH_STYLE_MAP = new Map<string, GitHubTechStyle>(TECH_STYLE_ENTRIES);

const FALLBACK_COLORS = [
  "#38BDF8",
  "#818CF8",
  "#34D399",
  "#FB7185",
  "#FBBF24",
  "#A78BFA",
  "#2DD4BF",
  "#F97316",
] as const;

function normalizeTechKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\+\+/g, "plusplus")
    .replace(/#/g, "sharp")
    .replace(/[\s._-]+/g, "");
}

function buildFallbackMonogram(label: string): string {
  const words = label
    .trim()
    .split(/[\s._/-]+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return words
      .slice(0, 3)
      .map((w) => w[0]!.toUpperCase())
      .join("");
  }
  const compact = label.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return (compact.slice(0, 3) || "?").padEnd(1, "?");
}

function hashTechName(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function resolveGitHubTechStyle(rawName: string): GitHubTechStyle {
  const trimmed = rawName.trim();
  const normalized = normalizeTechKey(trimmed);
  const direct = TECH_STYLE_MAP.get(normalized);
  if (direct) return direct;
  const withoutJsSuffix = normalized.endsWith("js")
    ? TECH_STYLE_MAP.get(normalized.slice(0, -2))
    : undefined;
  if (withoutJsSuffix) return withoutJsSuffix;
  const color = FALLBACK_COLORS[hashTechName(normalized || trimmed) % FALLBACK_COLORS.length]!;
  return {
    color,
    monogram: buildFallbackMonogram(trimmed),
    category: "tool",
  };
}

export function hexWithAlpha(hex: string, alpha: number): string {
  const cleaned = hex.replace(/^#/, "");
  const full =
    cleaned.length === 3
      ? cleaned
          .split("")
          .map((ch) => ch + ch)
          .join("")
      : cleaned;
  if (full.length !== 6) return hex;
  const r = Number.parseInt(full.slice(0, 2), 16);
  const g = Number.parseInt(full.slice(2, 4), 16);
  const b = Number.parseInt(full.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return hex;
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

export function readableTechAccent(hex: string, isDark: boolean): string {
  if (isDark) return hex;
  const cleaned = hex.replace(/^#/, "");
  if (cleaned.length !== 6) return hex;
  const r = Number.parseInt(cleaned.slice(0, 2), 16) / 255;
  const g = Number.parseInt(cleaned.slice(2, 4), 16) / 255;
  const b = Number.parseInt(cleaned.slice(4, 6), 16) / 255;
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (luminance <= 0.62) return hex;
  const scale = 0.68;
  const dr = Math.round(r * 255 * scale);
  const dg = Math.round(g * 255 * scale);
  const db = Math.round(b * 255 * scale);
  return `rgb(${dr}, ${dg}, ${db})`;
}
