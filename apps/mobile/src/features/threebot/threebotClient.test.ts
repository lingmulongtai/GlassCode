import { describe, expect, it, vi } from "vite-plus/test";

import {
  buildBotAvatarUrl,
  createThreebotClient,
  extractSessionCookieHeader,
  normalizeThreebotGatewayUrl,
  probeThreebotGateway,
  ThreebotApiError,
} from "./threebotClient";

describe("normalizeThreebotGatewayUrl", () => {
  it("normalizes trailing slashes and infers scheme for Tailscale and local hosts", () => {
    expect(normalizeThreebotGatewayUrl("https://oap16.tail123.ts.net/")).toBe(
      "https://oap16.tail123.ts.net",
    );
    expect(normalizeThreebotGatewayUrl("oap16.tail123.ts.net")).toBe(
      "https://oap16.tail123.ts.net",
    );
    expect(normalizeThreebotGatewayUrl("100.88.12.4:3780/")).toBe("http://100.88.12.4:3780");
    expect(normalizeThreebotGatewayUrl("127.0.0.1:3780")).toBe("http://127.0.0.1:3780");
    expect(normalizeThreebotGatewayUrl("ftp://invalid")).toBeNull();
    expect(normalizeThreebotGatewayUrl("   ")).toBeNull();
  });
});

describe("extractSessionCookieHeader", () => {
  it("extracts cookie pairs from Set-Cookie headers while stripping attributes", () => {
    const headers = new Headers();
    headers.append(
      "set-cookie",
      "bot_session=abc.123; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000",
    );
    expect(extractSessionCookieHeader(headers)).toBe("bot_session=abc.123");
  });
});

describe("buildBotAvatarUrl", () => {
  it("uses custom avatarImage path when provided and falls back to avatar.png", () => {
    expect(
      buildBotAvatarUrl("https://oap16.tail.ts.net/", {
        slug: "ship",
        avatarImage: "/api/bots/ship/avatar/deadbeef.webp",
      }),
    ).toBe("https://oap16.tail.ts.net/api/bots/ship/avatar/deadbeef.webp");
    expect(
      buildBotAvatarUrl("https://oap16.tail.ts.net/", {
        slug: "ship",
        avatarImage: null,
        avatarHash: "abcdef123456",
      }),
    ).toBe("https://oap16.tail.ts.net/api/bots/ship/avatar/abcdef123456.webp");
    expect(
      buildBotAvatarUrl("https://oap16.tail.ts.net/", {
        slug: "my bot",
        avatarImage: null,
      }),
    ).toBe("https://oap16.tail.ts.net/api/bots/my%20bot/avatar.png");
  });
});

describe("createThreebotClient", () => {
  it("authenticates, replays session cookie, and fetches bots", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: {
            "content-type": "application/json",
            "set-cookie": "bot_session=tok123; HttpOnly; Path=/",
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            bots: [
              {
                slug: "ship",
                name: "Ship",
                workspaceRoot: "/bots/ship",
                label: "",
                shape: "circle",
                color: "#6E9BFF",
                section: null,
                pinned: true,
                hidden: false,
                primary: true,
                notifications: true,
                projectId: "p1",
                mainThreadId: "t1",
                createdAt: "2027-01-01T00:00:00Z",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );

    const client = createThreebotClient({
      baseUrl: "http://100.64.0.10:3780",
      fetchImpl: fetchMock,
    });

    const login = await client.login("secret-pass");
    expect(login.ok).toBe(true);
    expect(login.cookieHeader).toBe("bot_session=tok123");

    const bots = await client.fetchBots();
    expect(bots).toHaveLength(1);
    expect(bots[0]?.slug).toBe("ship");

    const secondCallInit = fetchMock.mock.calls[1]?.[1];
    expect((secondCallInit?.headers as Record<string, string>)?.Cookie).toBe("bot_session=tok123");
  });

  it("throws ThreebotApiError with status and retryAfterSeconds on rate limit", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Too many attempts" }), {
        status: 429,
        headers: { "content-type": "application/json", "retry-after": "30" },
      }),
    );

    const client = createThreebotClient({
      baseUrl: "http://100.64.0.10:3780",
      fetchImpl: fetchMock,
    });

    await expect(client.login("bad")).rejects.toMatchObject({
      status: 429,
      retryAfterSeconds: 30,
      message: "Too many attempts",
    } satisfies Partial<ThreebotApiError>);
  });

  it("probes gateway health and session status for one-tap setup", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, version: "0.1.71" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ authenticated: true, passwordRequired: false, accessLogin: false }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );

    const probe = await probeThreebotGateway("https://oap16.tail4204cd.ts.net:8444/", {
      fetchImpl: fetchMock,
    });
    expect(probe.reachable).toBe(true);
    expect(probe.version).toBe("0.1.71");
    expect(probe.authenticated).toBe(true);
    expect(probe.passwordRequired).toBe(false);
  });

  it("reads and updates gateway settings including chatPermissions", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          userName: "Ryuta",
          timezone: "Asia/Tokyo",
          autoReview: true,
          chatPermissions: false,
          showToolActivity: true,
          showChatLimits: false,
          updateChannel: "stable",
          rules: { alwaysAsk: ["git push"], allowWithoutAsking: [] },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const client = createThreebotClient({
      baseUrl: "https://oap16.tail4204cd.ts.net:8444",
      fetchImpl: fetchMock,
    });
    const settings = await client.updateSettings({ chatPermissions: false, autoReview: true });
    expect(settings.chatPermissions).toBe(false);
    expect(settings.autoReview).toBe(true);
    expect(settings.rules.alwaysAsk).toEqual(["git push"]);
  });

  it("fetches gateway machines and forwards non-local environmentId on createBot", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            machines: [
              { environmentId: "env-oap16", label: "OAP16", local: true, status: "online" },
              { environmentId: "env-ombp", label: "OMBP", local: false, status: "online" },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ slug: "scout", name: "Scout" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ slug: "local-bot", name: "Local" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );

    const client = createThreebotClient({
      baseUrl: "https://oap16.tail4204cd.ts.net:8444",
      fetchImpl: fetchMock,
    });

    const machines = await client.fetchMachines();
    expect(machines).toEqual([
      { environmentId: "env-oap16", label: "OAP16", local: true, status: "online" },
      { environmentId: "env-ombp", label: "OMBP", local: false, status: "online" },
    ]);

    await client.createBot({ name: "Scout", environmentId: "env-ombp" });
    const remoteBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body ?? "{}"));
    expect(remoteBody).toMatchObject({ name: "Scout", environmentId: "env-ombp" });

    await client.createBot({ name: "Local", environmentId: "local" });
    const localBody = JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body ?? "{}"));
    expect(localBody.name).toBe("Local");
    expect(localBody.environmentId).toBeUndefined();
  });

  it("supports Threebot v0.1.72 open-tasks, main-bot, memory tidy, and project adoption endpoints", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            tasks: [{ id: "t1", title: "Review release notes", owner: "user", status: "open" }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "t1",
            title: "Review release notes",
            owner: "user",
            status: "done",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, slug: "ship" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, text: "## Notes\n- Tidied\n", revision: "rev2" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            projects: [{ id: "proj1", title: "trine", cwd: "/repo/trine", alreadyAdopted: false }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ slug: "trine", name: "trine" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );

    const client = createThreebotClient({
      baseUrl: "https://oap16.tail4204cd.ts.net:8444",
      fetchImpl: fetchMock,
    });

    const tasks = await client.fetchBotOpenTasks("ship");
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.owner).toBe("user");

    const updated = await client.updateBotOpenTask("ship", "t1", { status: "done" });
    expect(updated.status).toBe("done");

    const main = await client.setMainBot("ship");
    expect(main).toEqual({ ok: true, mainBotSlug: "ship" });

    const tidy = await client.tidyBotMemory({ slug: "ship", scope: "bot" });
    expect(tidy.revision).toBe("rev2");

    const projects = await client.fetchAdoptableProjects();
    expect(projects[0]?.id).toBe("proj1");

    const adopted = await client.adoptProjectAsBot({ projectId: "proj1", name: "trine" });
    expect(adopted.slug).toBe("trine");
  });
});
