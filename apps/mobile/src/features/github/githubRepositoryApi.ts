export interface GitHubRepoLanguageShare {
  readonly name: string;
  readonly bytes: number;
  readonly percent: number;
}

export interface GitHubRepoReleaseSummary {
  readonly tagName: string;
  readonly name: string | null;
  readonly publishedAt: string | null;
}

export interface GitHubRepoOverview {
  readonly fullName: string;
  readonly description: string | null;
  readonly isPrivate: boolean;
  readonly htmlUrl: string;
  readonly cloneUrl: string;
  readonly defaultBranch: string;
  readonly stars: number;
  readonly forks: number;
  readonly openIssues: number;
  readonly watchers: number;
  readonly licenseName: string | null;
  readonly topics: readonly string[];
  readonly homepage: string | null;
  readonly pushedAt: string | null;
  readonly updatedAt: string | null;
  readonly languages: readonly GitHubRepoLanguageShare[];
  readonly readmeMarkdown: string | null;
  readonly latestRelease: GitHubRepoReleaseSummary | null;
  readonly fetchedAt: number;
}

export interface GitHubRepoTreeEntry {
  readonly name: string;
  readonly path: string;
  readonly type: "dir" | "file" | "submodule" | "symlink";
  readonly size: number;
}

export interface GitHubRepoFileContent {
  readonly path: string;
  readonly name: string;
  readonly size: number;
  readonly text: string | null;
  readonly truncated: boolean;
  readonly binary: boolean;
}

export interface GitHubRepoCommitItem {
  readonly sha: string;
  readonly shortSha: string;
  readonly title: string;
  readonly authorName: string;
  readonly authorLogin: string | null;
  readonly committedAt: string | null;
  readonly htmlUrl: string;
}

export interface GitHubRepoIssueOrPrItem {
  readonly number: number;
  readonly title: string;
  readonly isPullRequest: boolean;
  readonly state: string;
  readonly authorLogin: string | null;
  readonly comments: number;
  readonly updatedAt: string | null;
  readonly labels: readonly { readonly name: string; readonly color: string | null }[];
  readonly htmlUrl: string;
}

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function decodeGitHubBase64Content(rawBase64: string): string {
  const cleaned = rawBase64.replace(/[^A-Za-z0-9+/=]/g, "");
  if (cleaned.length === 0) return "";
  const bytes: number[] = [];
  for (let i = 0; i < cleaned.length; i += 4) {
    const c1 = BASE64_ALPHABET.indexOf(cleaned[i] ?? "");
    const c2 = BASE64_ALPHABET.indexOf(cleaned[i + 1] ?? "");
    const c3 = cleaned[i + 2] === "=" ? -1 : BASE64_ALPHABET.indexOf(cleaned[i + 2] ?? "");
    const c4 = cleaned[i + 3] === "=" ? -1 : BASE64_ALPHABET.indexOf(cleaned[i + 3] ?? "");
    if (c1 < 0 || c2 < 0) break;
    bytes.push((c1 << 2) | (c2 >> 4));
    if (c3 >= 0) {
      bytes.push(((c2 & 15) << 4) | (c3 >> 2));
      if (c4 >= 0) {
        bytes.push(((c3 & 3) << 6) | c4);
      }
    }
  }
  const uint8 = new Uint8Array(bytes);
  if (typeof TextDecoder !== "undefined") {
    return new TextDecoder("utf-8", { fatal: false }).decode(uint8);
  }
  let out = "";
  for (let i = 0; i < uint8.length; i += 1) {
    out += String.fromCharCode(uint8[i]!);
  }
  return out;
}

export function parseGitHubRepoLanguages(raw: unknown): readonly GitHubRepoLanguageShare[] {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return [];
  const entries = Object.entries(raw as Record<string, unknown>)
    .filter(([, value]) => typeof value === "number" && Number.isFinite(value) && value > 0)
    .map(([name, value]) => ({ name, bytes: Math.round(value as number) }))
    .sort((left, right) => right.bytes - left.bytes);
  const total = entries.reduce((sum, entry) => sum + entry.bytes, 0);
  if (total <= 0) return [];
  return entries.slice(0, 6).map((entry) => ({
    name: entry.name,
    bytes: entry.bytes,
    percent: Math.round((entry.bytes / total) * 1000) / 10,
  }));
}

export function parseGitHubRepoContents(raw: unknown): readonly GitHubRepoTreeEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: GitHubRepoTreeEntry[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name : "";
    const path = typeof record.path === "string" ? record.path : "";
    const rawType = record.type;
    if (!name || !path) continue;
    const type: GitHubRepoTreeEntry["type"] =
      rawType === "dir" || rawType === "file" || rawType === "submodule" || rawType === "symlink"
        ? rawType
        : "file";
    const size = typeof record.size === "number" && Number.isFinite(record.size) ? record.size : 0;
    entries.push({ name, path, type, size });
  }
  return entries.sort((left, right) => {
    const leftDir = left.type === "dir" ? 0 : 1;
    const rightDir = right.type === "dir" ? 0 : 1;
    if (leftDir !== rightDir) return leftDir - rightDir;
    return left.name.localeCompare(right.name);
  });
}

export function parseGitHubRepoCommits(raw: unknown): readonly GitHubRepoCommitItem[] {
  if (!Array.isArray(raw)) return [];
  const commits: GitHubRepoCommitItem[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    const sha = typeof record.sha === "string" ? record.sha : "";
    const commitObj =
      typeof record.commit === "object" && record.commit !== null
        ? (record.commit as Record<string, unknown>)
        : null;
    const rawMessage = typeof commitObj?.message === "string" ? commitObj.message : "";
    const title = rawMessage.split(/\r?\n/)[0]?.trim() || sha.slice(0, 7);
    const commitAuthor =
      typeof commitObj?.author === "object" && commitObj.author !== null
        ? (commitObj.author as Record<string, unknown>)
        : null;
    const ghAuthor =
      typeof record.author === "object" && record.author !== null
        ? (record.author as Record<string, unknown>)
        : null;
    const authorLogin = typeof ghAuthor?.login === "string" ? ghAuthor.login : null;
    const authorName =
      (typeof commitAuthor?.name === "string" && commitAuthor.name.trim()) ||
      authorLogin ||
      "Unknown";
    const committedAt = typeof commitAuthor?.date === "string" ? commitAuthor.date : null;
    const htmlUrl = typeof record.html_url === "string" ? record.html_url : "";
    if (!sha) continue;
    commits.push({
      sha,
      shortSha: sha.slice(0, 7),
      title,
      authorName,
      authorLogin,
      committedAt,
      htmlUrl,
    });
  }
  return commits;
}

export function parseGitHubRepoIssuesAndPrs(raw: unknown): readonly GitHubRepoIssueOrPrItem[] {
  if (!Array.isArray(raw)) return [];
  const items: GitHubRepoIssueOrPrItem[] = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) continue;
    const record = entry as Record<string, unknown>;
    const number = typeof record.number === "number" ? record.number : null;
    const title = typeof record.title === "string" ? record.title.trim() : "";
    if (number === null || !title) continue;
    const userObj =
      typeof record.user === "object" && record.user !== null
        ? (record.user as Record<string, unknown>)
        : null;
    const rawLabels = Array.isArray(record.labels) ? record.labels : [];
    const labels = rawLabels.flatMap((label) => {
      if (typeof label !== "object" || label === null) return [];
      const rec = label as Record<string, unknown>;
      const name = typeof rec.name === "string" ? rec.name.trim() : "";
      if (!name) return [];
      const color =
        typeof rec.color === "string" && /^[0-9a-fA-F]{6}$/.test(rec.color)
          ? `#${rec.color}`
          : null;
      return [{ name, color }];
    });
    items.push({
      number,
      title,
      isPullRequest: typeof record.pull_request === "object" && record.pull_request !== null,
      state: typeof record.state === "string" ? record.state : "open",
      authorLogin: typeof userObj?.login === "string" ? userObj.login : null,
      comments: typeof record.comments === "number" ? record.comments : 0,
      updatedAt: typeof record.updated_at === "string" ? record.updated_at : null,
      labels: labels.slice(0, 4),
      htmlUrl: typeof record.html_url === "string" ? record.html_url : "",
    });
  }
  return items;
}

function splitFullName(fullName: string): readonly [string, string] | null {
  const parts = fullName.trim().split("/").filter(Boolean);
  if (parts.length !== 2) return null;
  return [encodeURIComponent(parts[0]!), encodeURIComponent(parts[1]!)] as const;
}

function encodeRepoPath(path: string): string {
  return path
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

async function fetchGitHubApiJson(
  url: string,
  token: string | null,
): Promise<{ readonly ok: boolean; readonly status: number; readonly json: unknown }> {
  try {
    const response = await fetch(url, {
      headers: {
        Accept: "application/vnd.github+json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!response.ok) {
      return { ok: false, status: response.status, json: null };
    }
    const json = await response.json().catch(() => null);
    return { ok: true, status: response.status, json };
  } catch {
    return { ok: false, status: 0, json: null };
  }
}

const overviewCache = new Map<string, GitHubRepoOverview>();
const directoryCache = new Map<string, readonly GitHubRepoTreeEntry[]>();
const commitsCache = new Map<string, readonly GitHubRepoCommitItem[]>();
const issuesCache = new Map<string, readonly GitHubRepoIssueOrPrItem[]>();

export function getCachedGitHubRepoOverview(fullName: string): GitHubRepoOverview | null {
  return overviewCache.get(fullName.toLowerCase()) ?? null;
}

export function getCachedGitHubRepoDirectory(
  fullName: string,
  path: string,
): readonly GitHubRepoTreeEntry[] | null {
  return directoryCache.get(`${fullName.toLowerCase()}:${path}`) ?? null;
}

export function getCachedGitHubRepoCommits(
  fullName: string,
): readonly GitHubRepoCommitItem[] | null {
  return commitsCache.get(fullName.toLowerCase()) ?? null;
}

export function getCachedGitHubRepoIssuesAndPrs(
  fullName: string,
): readonly GitHubRepoIssueOrPrItem[] | null {
  return issuesCache.get(fullName.toLowerCase()) ?? null;
}

export type GitHubRepoApiErrorCode =
  | "invalid_repo"
  | "auth_required"
  | "rate_limited"
  | "overview_failed"
  | "files_failed"
  | "file_failed"
  | "commits_failed"
  | "activity_failed";

export async function fetchGitHubRepositoryOverview(
  fullName: string,
  fallback: {
    readonly description: string | null;
    readonly isPrivate: boolean;
    readonly htmlUrl: string;
    readonly stars: number;
    readonly pushedAt: string | null;
    readonly updatedAt: string | null;
  },
  token: string | null = null,
): Promise<{
  readonly overview: GitHubRepoOverview | null;
  readonly error: GitHubRepoApiErrorCode | null;
}> {
  const split = splitFullName(fullName);
  if (!split) return { overview: null, error: "invalid_repo" };
  const [owner, repo] = split;
  const base = `https://api.github.com/repos/${owner}/${repo}`;

  const [metaRes, langRes, readmeRes, releaseRes] = await Promise.all([
    fetchGitHubApiJson(base, token),
    fetchGitHubApiJson(`${base}/languages`, token),
    fetchGitHubApiJson(`${base}/readme`, token),
    fetchGitHubApiJson(`${base}/releases/latest`, token),
  ]);

  if (!metaRes.ok || typeof metaRes.json !== "object" || metaRes.json === null) {
    const cached = getCachedGitHubRepoOverview(fullName);
    const error: GitHubRepoApiErrorCode =
      metaRes.status === 404 && !token
        ? "auth_required"
        : metaRes.status === 403
          ? "rate_limited"
          : "overview_failed";
    return { overview: cached, error };
  }

  const record = metaRes.json as Record<string, unknown>;
  const licenseObj =
    typeof record.license === "object" && record.license !== null
      ? (record.license as Record<string, unknown>)
      : null;
  const topics = Array.isArray(record.topics)
    ? record.topics.filter(
        (topic): topic is string => typeof topic === "string" && topic.length > 0,
      )
    : [];

  let readmeMarkdown: string | null = null;
  if (readmeRes.ok && typeof readmeRes.json === "object" && readmeRes.json !== null) {
    const readmeRec = readmeRes.json as Record<string, unknown>;
    if (typeof readmeRec.content === "string") {
      readmeMarkdown = decodeGitHubBase64Content(readmeRec.content);
    }
  }

  let latestRelease: GitHubRepoReleaseSummary | null = null;
  if (releaseRes.ok && typeof releaseRes.json === "object" && releaseRes.json !== null) {
    const releaseRec = releaseRes.json as Record<string, unknown>;
    if (typeof releaseRec.tag_name === "string" && releaseRec.tag_name.trim()) {
      latestRelease = {
        tagName: releaseRec.tag_name.trim(),
        name: typeof releaseRec.name === "string" ? releaseRec.name.trim() || null : null,
        publishedAt: typeof releaseRec.published_at === "string" ? releaseRec.published_at : null,
      };
    }
  }

  const overview: GitHubRepoOverview = {
    fullName: typeof record.full_name === "string" ? record.full_name : fullName,
    description: typeof record.description === "string" ? record.description : fallback.description,
    isPrivate: typeof record.private === "boolean" ? record.private : fallback.isPrivate,
    htmlUrl: typeof record.html_url === "string" ? record.html_url : fallback.htmlUrl,
    cloneUrl: typeof record.clone_url === "string" ? record.clone_url : `${fallback.htmlUrl}.git`,
    defaultBranch:
      typeof record.default_branch === "string" && record.default_branch.trim()
        ? record.default_branch.trim()
        : "main",
    stars: typeof record.stargazers_count === "number" ? record.stargazers_count : fallback.stars,
    forks: typeof record.forks_count === "number" ? record.forks_count : 0,
    openIssues: typeof record.open_issues_count === "number" ? record.open_issues_count : 0,
    watchers: typeof record.subscribers_count === "number" ? record.subscribers_count : 0,
    licenseName:
      typeof licenseObj?.spdx_id === "string" && licenseObj.spdx_id !== "NOASSERTION"
        ? licenseObj.spdx_id
        : typeof licenseObj?.name === "string"
          ? licenseObj.name
          : null,
    topics: topics.slice(0, 10),
    homepage:
      typeof record.homepage === "string" && record.homepage.trim().length > 0
        ? record.homepage.trim()
        : null,
    pushedAt: typeof record.pushed_at === "string" ? record.pushed_at : fallback.pushedAt,
    updatedAt: typeof record.updated_at === "string" ? record.updated_at : fallback.updatedAt,
    languages: langRes.ok ? parseGitHubRepoLanguages(langRes.json) : [],
    readmeMarkdown,
    latestRelease,
    fetchedAt: Date.now(),
  };
  overviewCache.set(fullName.toLowerCase(), overview);
  return { overview, error: null };
}

export async function fetchGitHubRepositoryDirectory(
  fullName: string,
  path: string,
  ref?: string,
  token: string | null = null,
): Promise<{
  readonly entries: readonly GitHubRepoTreeEntry[];
  readonly error: GitHubRepoApiErrorCode | null;
}> {
  const split = splitFullName(fullName);
  if (!split) return { entries: [], error: "invalid_repo" };
  const [owner, repo] = split;
  const encodedPath = encodeRepoPath(path);
  const query = ref ? `?ref=${encodeURIComponent(ref)}` : "";
  const url = encodedPath
    ? `https://api.github.com/repos/${owner}/${repo}/contents/${encodedPath}${query}`
    : `https://api.github.com/repos/${owner}/${repo}/contents${query}`;
  const res = await fetchGitHubApiJson(url, token);
  if (!res.ok) {
    return {
      entries: getCachedGitHubRepoDirectory(fullName, path) ?? [],
      error: "files_failed",
    };
  }
  const entries = parseGitHubRepoContents(res.json);
  directoryCache.set(`${fullName.toLowerCase()}:${path}`, entries);
  return { entries, error: null };
}

const MAX_INLINE_FILE_BYTES = 200_000;

export async function fetchGitHubRepositoryFile(
  fullName: string,
  path: string,
  ref?: string,
  token: string | null = null,
): Promise<{
  readonly file: GitHubRepoFileContent | null;
  readonly error: GitHubRepoApiErrorCode | null;
}> {
  const split = splitFullName(fullName);
  if (!split) return { file: null, error: "invalid_repo" };
  const [owner, repo] = split;
  const encodedPath = encodeRepoPath(path);
  const query = ref ? `?ref=${encodeURIComponent(ref)}` : "";
  const url = `https://api.github.com/repos/${owner}/${repo}/contents/${encodedPath}${query}`;
  const res = await fetchGitHubApiJson(url, token);
  if (!res.ok || typeof res.json !== "object" || res.json === null) {
    return { file: null, error: "file_failed" };
  }
  const record = res.json as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name : (path.split("/").at(-1) ?? path);
  const size = typeof record.size === "number" ? record.size : 0;
  if (size > MAX_INLINE_FILE_BYTES) {
    return {
      file: { path, name, size, text: null, truncated: true, binary: false },
      error: null,
    };
  }
  const rawContent = typeof record.content === "string" ? record.content : null;
  if (rawContent === null) {
    return {
      file: { path, name, size, text: null, truncated: true, binary: false },
      error: null,
    };
  }
  const decoded = decodeGitHubBase64Content(rawContent);
  const looksBinary = decoded.slice(0, 1024).includes("\u0000");
  return {
    file: {
      path,
      name,
      size,
      text: looksBinary ? null : decoded,
      truncated: false,
      binary: looksBinary,
    },
    error: null,
  };
}

export async function fetchGitHubRepositoryCommits(
  fullName: string,
  branch?: string,
  token: string | null = null,
): Promise<{
  readonly commits: readonly GitHubRepoCommitItem[];
  readonly error: GitHubRepoApiErrorCode | null;
}> {
  const split = splitFullName(fullName);
  if (!split) return { commits: [], error: "invalid_repo" };
  const [owner, repo] = split;
  const shaParam = branch ? `&sha=${encodeURIComponent(branch)}` : "";
  const url = `https://api.github.com/repos/${owner}/${repo}/commits?per_page=25${shaParam}`;
  const res = await fetchGitHubApiJson(url, token);
  if (!res.ok) {
    return {
      commits: getCachedGitHubRepoCommits(fullName) ?? [],
      error: "commits_failed",
    };
  }
  const commits = parseGitHubRepoCommits(res.json);
  commitsCache.set(fullName.toLowerCase(), commits);
  return { commits, error: null };
}

export async function fetchGitHubRepositoryIssuesAndPrs(
  fullName: string,
  token: string | null = null,
): Promise<{
  readonly items: readonly GitHubRepoIssueOrPrItem[];
  readonly error: GitHubRepoApiErrorCode | null;
}> {
  const split = splitFullName(fullName);
  if (!split) return { items: [], error: "invalid_repo" };
  const [owner, repo] = split;
  const url = `https://api.github.com/repos/${owner}/${repo}/issues?state=open&per_page=25`;
  const res = await fetchGitHubApiJson(url, token);
  if (!res.ok) {
    return {
      items: getCachedGitHubRepoIssuesAndPrs(fullName) ?? [],
      error: "activity_failed",
    };
  }
  const items = parseGitHubRepoIssuesAndPrs(res.json);
  issuesCache.set(fullName.toLowerCase(), items);
  return { items, error: null };
}
