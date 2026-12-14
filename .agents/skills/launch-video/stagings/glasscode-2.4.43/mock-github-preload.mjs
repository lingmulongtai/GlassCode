// Isolated fetch mock preloaded ONLY into GlassCode promo fixture servers via NODE_OPTIONS.
// Intercepts api.github.com / github.com requests to serve fictional @mika-studio data
// so zero real credentials, emails, or repositories ever enter a promo capture.

const originalFetch = globalThis.fetch.bind(globalThis);

const PROFILE = {
  id: 8420911,
  login: "mika-studio",
  name: "Mika Sato",
  public_repos: 18,
  avatar_url: null,
  bio: "Mobile shaders, adaptive layouts & developer tools",
  location: "Studio",
  email: null,
  followers: 84,
  following: 27,
};

const REPOS = [
  {
    id: 90101,
    full_name: "mika-studio/prism-ui",
    name: "prism-ui",
    private: false,
    html_url: "https://github.com/mika-studio/prism-ui",
    description: "Android Liquid Glass AGSL shader primitives & Compose lens controls",
    stargazers_count: 418,
    updated_at: new Date(Date.now() - 18 * 60_000).toISOString(),
    pushed_at: new Date(Date.now() - 18 * 60_000).toISOString(),
    language: "Kotlin",
  },
  {
    id: 90102,
    full_name: "mika-studio/aurora-engine",
    name: "aurora-engine",
    private: false,
    html_url: "https://github.com/mika-studio/aurora-engine",
    description: "Adaptive split-pane workspace layouts & compositor toolkit",
    stargazers_count: 274,
    updated_at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
    pushed_at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
    language: "TypeScript",
  },
  {
    id: 90103,
    full_name: "mika-studio/orbit-cli",
    name: "orbit-cli",
    private: false,
    html_url: "https://github.com/mika-studio/orbit-cli",
    description: "Zero-config remote development sync & session multiplexer",
    stargazers_count: 193,
    updated_at: new Date(Date.now() - 5 * 3_600_000).toISOString(),
    pushed_at: new Date(Date.now() - 5 * 3_600_000).toISOString(),
    language: "Rust",
  },
  {
    id: 90104,
    full_name: "mika-studio/lumen-shader",
    name: "lumen-shader",
    private: false,
    html_url: "https://github.com/mika-studio/lumen-shader",
    description: "Real-time chromatic dispersion and frosted surface testbed",
    stargazers_count: 146,
    updated_at: new Date(Date.now() - 19 * 3_600_000).toISOString(),
    pushed_at: new Date(Date.now() - 19 * 3_600_000).toISOString(),
    language: "GLSL",
  },
  {
    id: 90105,
    full_name: "mika-studio/slate-tokens",
    name: "slate-tokens",
    private: false,
    html_url: "https://github.com/mika-studio/slate-tokens",
    description: "Dark OLED color systems and OKLCH palette generators",
    stargazers_count: 112,
    updated_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    pushed_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    language: "TypeScript",
  },
];

function buildContributionCalendar() {
  const weeks = [];
  const levels = ["NONE", "FIRST_QUARTILE", "SECOND_QUARTILE", "THIRD_QUARTILE", "FOURTH_QUARTILE"];
  const today = new Date();
  const start = new Date(today.getTime() - 52 * 7 * 86_400_000);
  // Align to Sunday
  start.setUTCDate(start.getUTCDate() - start.getUTCDay());

  let total = 0;
  for (let w = 0; w < 53; w += 1) {
    const contributionDays = [];
    for (let d = 0; d < 7; d += 1) {
      const dt = new Date(start.getTime() + (w * 7 + d) * 86_400_000);
      if (dt > today) break;
      const hash = ((w * 37 + d * 19 + 7) * 2654435761) >>> 0;
      const activityBias = w > 42 ? 2 : w > 28 ? 1 : 0;
      const raw = (hash % 11) + activityBias;
      const count = raw < 3 ? 0 : raw < 6 ? 2 : raw < 9 ? 5 : raw < 11 ? 9 : 14;
      const level = count === 0 ? 0 : count <= 2 ? 1 : count <= 5 ? 2 : count <= 9 ? 3 : 4;
      total += count;
      contributionDays.push({
        date: dt.toISOString().slice(0, 10),
        contributionCount: count,
        contributionLevel: levels[level],
      });
    }
    if (contributionDays.length > 0) {
      weeks.push({ contributionDays });
    }
  }
  return { totalContributions: total, weeks };
}

const CALENDAR = buildContributionCalendar();

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "x-ratelimit-limit": "5000",
      "x-ratelimit-remaining": "4982",
    },
  });
}

function handleGraphQl(bodyText) {
  let payload = {};
  try {
    payload = JSON.parse(bodyText || "{}");
  } catch {}
  const query = String(payload.query || "");

  if (query.includes("DashboardContributions")) {
    return jsonResponse({
      data: {
        viewer: {
          isDeveloperProgramMember: true,
          pinnedItems: {
            nodes: REPOS.slice(0, 4).map((repo) => ({ databaseId: repo.id })),
          },
          today: { totalCommitContributions: 12 },
          week: { totalCommitContributions: 48 },
          month: { totalCommitContributions: 186 },
          rolling: { contributionCalendar: CALENDAR },
          year: {
            totalCommitContributions: 1_428,
            totalIssueContributions: 94,
            totalPullRequestContributions: 162,
            totalPullRequestReviewContributions: 118,
            restrictedContributionsCount: 0,
            contributionCalendar: CALENDAR,
          },
        },
      },
    });
  }

  if (query.includes("RepositoryActivity")) {
    return jsonResponse({
      data: {
        viewer: {
          year: {
            commits: REPOS.map((r, i) => ({
              repository: { nameWithOwner: r.full_name },
              contributions: {
                nodes: [{ commitCount: Math.max(40, 420 - i * 75) }],
                pageInfo: { hasNextPage: false },
              },
            })),
            issues: REPOS.map((r, i) => ({
              repository: { nameWithOwner: r.full_name },
              contributions: { totalCount: Math.max(4, 24 - i * 4) },
            })),
            pulls: REPOS.map((r, i) => ({
              repository: { nameWithOwner: r.full_name },
              contributions: { totalCount: Math.max(8, 42 - i * 7) },
            })),
            reviews: REPOS.map((r, i) => ({
              repository: { nameWithOwner: r.full_name },
              contributions: { totalCount: Math.max(6, 32 - i * 5) },
            })),
          },
        },
      },
    });
  }

  if (query.includes("PullRequestsByHead")) {
    return jsonResponse({
      data: {
        repository: {
          pullRequests: {
            nodes: [],
          },
        },
      },
    });
  }

  return jsonResponse({
    data: {
      viewer: { login: PROFILE.login, name: PROFILE.name },
      repository: { pullRequests: { nodes: [] } },
    },
  });
}

globalThis.fetch = async function promoMockFetch(input, init) {
  const urlString =
    typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  let parsed;
  try {
    parsed = new URL(urlString);
  } catch {
    return originalFetch(input, init);
  }

  if (parsed.hostname === "api.github.com") {
    const path = parsed.pathname;
    if (path === "/graphql") {
      const bodyText =
        typeof init?.body === "string"
          ? init.body
          : input instanceof Request
            ? await input.clone().text()
            : "";
      return handleGraphQl(bodyText);
    }
    if (path === "/user" || path === `/users/${PROFILE.login}`) {
      return jsonResponse(PROFILE);
    }
    if (path === "/user/repos" || path === `/users/${PROFILE.login}/repos`) {
      const page = Number(parsed.searchParams.get("page") || "1");
      return jsonResponse(page <= 1 ? REPOS : []);
    }
    if (path === "/user/starred" || path === `/users/${PROFILE.login}/starred`) {
      const page = Number(parsed.searchParams.get("page") || "1");
      return jsonResponse(page <= 1 ? REPOS.slice(1, 5) : []);
    }
    if (path.startsWith("/search/issues")) {
      return jsonResponse({ total_count: 14, items: [] });
    }
    if (path.includes("/readme")) {
      const md =
        "# Mika Sato\n\nBuilding Liquid Glass shaders, Kotlin Compose controls, and TypeScript workspace layouts.\n";
      return jsonResponse({
        content: Buffer.from(md, "utf8").toString("base64"),
        encoding: "base64",
      });
    }
    return jsonResponse([]);
  }

  if (parsed.hostname === "github.com") {
    return new Response("<html><body><main>mika-studio</main></body></html>", {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }

  return originalFetch(input, init);
};
