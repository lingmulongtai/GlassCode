export interface ParsedGitHubPublicBadge {
  readonly slug: string;
  readonly tier: number;
  readonly imageUrl: string;
}

const KNOWN_BADGE_SLUGS = new Set([
  "pull-shark",
  "starstruck",
  "pair-extraordinaire",
  "galaxy-brain",
  "quickdraw",
  "yolo",
  "public-sponsor",
]);

const TIER_ORDER = ["default", "bronze", "silver", "gold"] as const;

const BADGE_URL_PATTERN =
  /https:\/\/github\.githubassets\.com\/(?:images\/modules\/profile\/achievements|assets)\/([a-z-]+)-(default|bronze|silver|gold)-[a-fA-F0-9]+\.png/g;

const EXACT_BADGE_URL_PATTERN =
  /^https:\/\/github\.githubassets\.com\/(?:images\/modules\/profile\/achievements|assets)\/[a-z-]+-(?:default|bronze|silver|gold)-[a-fA-F0-9]+\.png$/;

const GITHUB_OWNER_PATTERN = /^[A-Za-z0-9-]{1,39}$/;
const GITHUB_REPO_NAME_PATTERN = /^[A-Za-z0-9_.-]{1,100}$/;

export function isValidGitHubLogin(value: string): boolean {
  return GITHUB_OWNER_PATTERN.test(value);
}

export function safeGitHubBadgeImageUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  return EXACT_BADGE_URL_PATTERN.test(value) ? value : null;
}

export function safeGitHubAvatarUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (
      parsed.protocol === "https:" &&
      parsed.hostname === "avatars.githubusercontent.com" &&
      !parsed.username &&
      !parsed.password
    ) {
      return parsed.toString();
    }
  } catch {
    // Ignore malformed URLs.
  }
  return null;
}

export function isGitHubRepositoryUrl(
  value: string,
  fullName: string,
  expectedHost = "github.com",
): boolean {
  const parts = fullName.split("/");
  if (parts.length !== 2) return false;
  const [owner, repo] = parts;
  if (
    !owner ||
    !repo ||
    !GITHUB_OWNER_PATTERN.test(owner) ||
    !GITHUB_REPO_NAME_PATTERN.test(repo) ||
    repo === "." ||
    repo === ".."
  ) {
    return false;
  }
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === "https:" &&
      parsed.hostname.toLowerCase() === expectedHost.toLowerCase() &&
      (parsed.port === "" || parsed.port === "443") &&
      parsed.username === "" &&
      parsed.password === "" &&
      parsed.search === "" &&
      parsed.hash === "" &&
      parsed.pathname === `/${owner}/${repo}`
    );
  } catch {
    return false;
  }
}

export function parseGitHubBadges(html: string): ReadonlyArray<ParsedGitHubPublicBadge> {
  const bestBySlug = new Map<string, ParsedGitHubPublicBadge>();
  BADGE_URL_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = BADGE_URL_PATTERN.exec(html)) !== null) {
    const imageUrl = match[0];
    const slug = match[1];
    const tierName = match[2];
    if (!slug || !tierName || !KNOWN_BADGE_SLUGS.has(slug)) continue;
    if (!html.includes(`achievement=${slug}`)) continue;
    const tier = TIER_ORDER.indexOf(tierName as (typeof TIER_ORDER)[number]) + 1;
    if (tier <= 0) continue;
    const existing = bestBySlug.get(slug);
    if (!existing || tier > existing.tier) {
      bestBySlug.set(slug, { slug, tier, imageUrl });
    }
    if (bestBySlug.size >= 7 && !existing) break;
  }
  return [...bestBySlug.values()].slice(0, 7);
}

export function parseGitHubStack(readme: string): {
  readonly stack: ReadonlyArray<string>;
  readonly learning: ReadonlyArray<string>;
} {
  const lists: Array<ReadonlyArray<string>> = [];
  const urlRegex = /https:\/\/skillicons\.dev\/icons\?[^\s"<>)]*/g;
  let urlMatch: RegExpExecArray | null;
  while ((urlMatch = urlRegex.exec(readme)) !== null) {
    const iconsMatch = /(?:[?&]|&amp;)i=([a-z0-9,]+)/.exec(urlMatch[0]);
    if (!iconsMatch?.[1]) continue;
    const items = [
      ...new Set(iconsMatch[1].split(",").filter((id) => /^[a-z0-9]{1,24}$/.test(id))),
    ].slice(0, 40);
    if (items.length > 0) {
      lists.push(items);
      if (lists.length >= 2) break;
    }
  }
  return {
    stack: lists[0] ?? [],
    learning: lists[1] ?? [],
  };
}
