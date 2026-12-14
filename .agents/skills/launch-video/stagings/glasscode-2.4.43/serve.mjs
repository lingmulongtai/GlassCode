#!/usr/bin/env node
// Starts 3 isolated branded GlassCode promo environments (studio, workstation, laptop),
// a local HTTP quota mock server, and isolated GitHub API preload mocks.
// Zero host credentials, emails, real hostnames, or owner usage numbers ever enter the app.
//
// Usage: node serve.mjs <out-dir> [--host 0.0.0.0]

import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

import {
  PROMO_ENVIRONMENTS,
  PROMO_HERO_EXTRA_MESSAGES,
  PROMO_PRIMARY_THREAD_ID,
  PROMO_PROJECTS,
  PROMO_TERMINAL_BUFFER,
  PROMO_THREADS,
  PROMO_WORKSPACE_FILES,
  buildSyntheticClaudeTranscriptJsonl,
  buildSyntheticQuotaResponse,
  buildSyntheticWidgetSnapshots,
} from "./fixtures.mjs";

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);
const HERE = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const REPO_ROOT = NodePath.resolve(HERE, "../../../../..");
const MOCK_GITHUB_PRELOAD_URL = NodeURL.pathToFileURL(
  NodePath.join(HERE, "mock-github-preload.mjs"),
).href;

const MODEL_SELECTION = JSON.stringify({
  instanceId: "claudeAgent",
  model: "claude-sonnet-4-6",
});

const PROJECT_SCRIPTS = JSON.stringify([
  { id: "dev", name: "Dev", command: "pnpm dev", icon: "play", runOnWorktreeCreate: false },
  { id: "test", name: "Tests", command: "pnpm test", icon: "test", runOnWorktreeCreate: false },
]);

const SEEDED_V1_TABLES = [
  "projection_thread_messages",
  "projection_thread_sessions",
  "projection_threads",
];
const SEEDED_PROJECTION_TABLES = [...SEEDED_V1_TABLES, "projection_projects"];

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function minutesBefore(now, minutes) {
  return new Date(now - minutes * 60_000).toISOString();
}

async function reserveAvailablePort() {
  return await new Promise((resolve, reject) => {
    const server = NodeNet.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Could not reserve a local port."));
        return;
      }
      server.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
}

async function waitForPort(port, label, child = null, timeoutMs = 150_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child && child.exitCode !== null) {
      throw new Error(`${label} exited early with code ${child.exitCode}.`);
    }
    const open = await new Promise((resolve) => {
      const socket = NodeNet.createConnection({ host: "127.0.0.1", port });
      socket.once("connect", () => {
        socket.destroy();
        resolve(true);
      });
      socket.once("error", () => resolve(false));
      socket.setTimeout(500, () => {
        socket.destroy();
        resolve(false);
      });
    });
    if (open) return;
    await delay(300);
  }
  throw new Error(`${label} did not open port ${port} within ${timeoutMs}ms.`);
}

async function waitForEnvironmentReady(port, label, child = null, timeoutMs = 150_000) {
  await waitForPort(port, label, child, timeoutMs);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child && child.exitCode !== null) {
      throw new Error(`${label} exited early with code ${child.exitCode}.`);
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/.well-known/t3/environment`);
      if (res.ok) return await res.json();
    } catch {}
    await delay(250);
  }
  throw new Error(
    `${label} did not return 200 on /.well-known/t3/environment within ${timeoutMs}ms.`,
  );
}

async function waitForFileContent(filePath, label, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const content = await NodeFSP.readFile(filePath, "utf8").then(
      (v) => v.trim(),
      () => "",
    );
    if (content) return content;
    await delay(250);
  }
  throw new Error(`${label} not written to ${filePath} within ${timeoutMs}ms.`);
}

async function stopProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once("exit", () => resolve()));
  child.kill("SIGTERM");
  await Promise.race([exited, delay(4_000)]);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill("SIGKILL");
    await Promise.race([exited, delay(1_000)]);
  }
}

async function runGit(workspaceRoot, args) {
  await execFile("git", args, {
    cwd: workspaceRoot,
    env: {
      ...NodeProcess.env,
      GIT_AUTHOR_NAME: "Demo Studio",
      GIT_AUTHOR_EMAIL: "demo@glasscode-demo.example",
      GIT_COMMITTER_NAME: "Demo Studio",
      GIT_COMMITTER_EMAIL: "demo@glasscode-demo.example",
      GIT_CONFIG_GLOBAL: NodePath.join(workspaceRoot, ".empty-gitconfig"),
    },
  });
}

async function seedProjectWorkspace(workspaceRoot, project) {
  await NodeFSP.mkdir(workspaceRoot, { recursive: true });
  await NodeFSP.writeFile(NodePath.join(workspaceRoot, "favicon.svg"), project.favicon, "utf8");
  const files = PROMO_WORKSPACE_FILES[project.id] ?? { base: {}, dirty: {} };
  for (const [relPath, content] of Object.entries(files.base)) {
    const full = NodePath.join(workspaceRoot, relPath);
    await NodeFSP.mkdir(NodePath.dirname(full), { recursive: true });
    await NodeFSP.writeFile(full, content, "utf8");
  }
  await runGit(workspaceRoot, ["init", "-b", "main"]);
  await runGit(workspaceRoot, ["remote", "add", "origin", project.repositoryUrl]);
  await runGit(workspaceRoot, ["add", "."]);
  await runGit(workspaceRoot, ["commit", "-m", `Initial ${project.title} setup`]);

  if (project.id === "prism-ui") {
    await runGit(workspaceRoot, ["checkout", "-b", "feat/agsl-edge-refraction"]);
  } else if (project.id === "aurora-engine") {
    await runGit(workspaceRoot, ["checkout", "-b", "feat/resizable-sidebar"]);
  }
  for (const [relPath, content] of Object.entries(files.dirty)) {
    const full = NodePath.join(workspaceRoot, relPath);
    await NodeFSP.mkdir(NodePath.dirname(full), { recursive: true });
    await NodeFSP.writeFile(full, content, "utf8");
  }
}

function hasSeedableSchema(dbPath) {
  let db;
  try {
    db = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true });
  } catch {
    return false;
  }
  try {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name IN (${SEEDED_PROJECTION_TABLES.map(() => "?").join(", ")})`,
      )
      .get(...SEEDED_PROJECTION_TABLES);
    if (Number(row?.count ?? 0) !== SEEDED_PROJECTION_TABLES.length) return false;
    const cols = new Set(
      db
        .prepare("PRAGMA table_info(projection_threads)")
        .all()
        .map((c) => c.name),
    );
    return cols.has("settled_override") && cols.has("snoozed_until") && cols.has("snoozed_at");
  } catch {
    return false;
  } finally {
    db.close();
  }
}

async function waitForSeedableSchema(dbPath, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (hasSeedableSchema(dbPath)) return;
    await delay(250);
  }
  throw new Error(`Server did not migrate ${dbPath} within ${timeoutMs}ms.`);
}

function seedEnvironmentDb(dbPath, workspaceRoots, projects, threads, now) {
  const db = new NodeSqlite.DatabaseSync(dbPath, { timeout: 30_000 });
  try {
    db.exec("BEGIN IMMEDIATE");
    for (const table of SEEDED_V1_TABLES) {
      db.exec(`DELETE FROM ${table}`);
    }

    const insertProject = db.prepare(
      `INSERT OR REPLACE INTO projection_projects (
        project_id, title, workspace_root, default_model_selection_json, scripts_json,
        created_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
    );
    for (const [index, project] of projects.entries()) {
      const root = workspaceRoots.get(project.id);
      const latestMinutes = Math.min(
        ...threads.filter((t) => t.projectId === project.id).map((t) => t.minutesAgo),
      );
      insertProject.run(
        project.id,
        project.title,
        root,
        MODEL_SELECTION,
        PROJECT_SCRIPTS,
        minutesBefore(now, 60 * 24 * (60 - index * 10)),
        minutesBefore(now, Number.isFinite(latestMinutes) ? latestMinutes : 5),
      );
    }

    const insertThread = db.prepare(
      `INSERT INTO projection_threads (
        thread_id, project_id, title, model_selection_json, runtime_mode, interaction_mode,
        branch, worktree_path, latest_turn_id, latest_user_message_at, pending_approval_count,
        pending_user_input_count, has_actionable_proposed_plan, created_at, updated_at,
        archived_at, deleted_at, settled_override, settled_at, snoozed_until, snoozed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NULL, NULL, ?, ?, ?, ?)`,
    );
    const insertSession = db.prepare(
      `INSERT INTO projection_thread_sessions (
        thread_id, status, provider_name, provider_instance_id, provider_session_id,
        provider_thread_id, runtime_mode, active_turn_id, last_error, updated_at
      ) VALUES (?, ?, 'Claude', 'claudeAgent', NULL, NULL, 'full-access', ?, NULL, ?)`,
    );
    const insertMessage = db.prepare(
      `INSERT INTO projection_thread_messages (
        message_id, thread_id, turn_id, role, text, is_streaming, attachments_json,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?)`,
    );

    const seededIds = new Set();
    for (const thread of threads) {
      seededIds.add(thread.id);
      const root = workspaceRoots.get(thread.projectId);
      const turnId = `${thread.id}-turn`;
      const updatedAt = minutesBefore(now, thread.minutesAgo);
      const isWorking = thread.state === "working";
      const snoozedUntil =
        thread.snoozeMinutes === undefined
          ? null
          : new Date(now + thread.snoozeMinutes * 60_000).toISOString();
      const snoozedAt =
        thread.snoozeMinutes === undefined
          ? null
          : minutesBefore(now, Math.max(1, Math.floor(thread.minutesAgo / 2)));

      insertThread.run(
        thread.id,
        thread.projectId,
        thread.title,
        MODEL_SELECTION,
        "full-access",
        thread.state === "plan" ? "plan" : "default",
        thread.branch,
        root,
        turnId,
        minutesBefore(now, thread.minutesAgo + 1),
        thread.state === "approval" ? 1 : 0,
        thread.state === "plan" ? 1 : 0,
        minutesBefore(now, thread.minutesAgo + 90),
        updatedAt,
        thread.settled ? "settled" : null,
        thread.settled ? updatedAt : null,
        snoozedUntil,
        snoozedAt,
      );
      insertSession.run(
        thread.id,
        isWorking ? "running" : "ready",
        isWorking ? turnId : null,
        updatedAt,
      );

      const reqTime = minutesBefore(now, thread.minutesAgo + 5);
      insertMessage.run(
        `${thread.id}-request`,
        thread.id,
        turnId,
        "user",
        thread.request,
        reqTime,
        reqTime,
      );
      if (thread.response !== null) {
        insertMessage.run(
          `${thread.id}-answer`,
          thread.id,
          turnId,
          "assistant",
          thread.response,
          updatedAt,
          updatedAt,
        );
      }
    }

    for (const [idx, msg] of PROMO_HERO_EXTRA_MESSAGES.entries()) {
      if (!seededIds.has(msg.threadId)) continue;
      const ts = minutesBefore(now, msg.minutesAgo);
      insertMessage.run(
        msg.id,
        msg.threadId,
        `${msg.threadId}-extra-${idx}`,
        msg.role,
        msg.text,
        ts,
        ts,
      );
    }

    db.exec("COMMIT");
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {}
    throw error;
  } finally {
    db.close();
  }
}

async function createIsolatedFakeHome(baseDir, includeUsageLogs) {
  const fakeHome = NodePath.join(baseDir, "fake-home");
  const fakeAppData = NodePath.join(fakeHome, "AppData", "Roaming");
  const fakeLocalAppData = NodePath.join(fakeHome, "AppData", "Local");
  const claudeDir = NodePath.join(fakeHome, ".claude");
  const codexDir = NodePath.join(fakeHome, ".codex");
  const ghConfigDir = NodePath.join(fakeHome, ".config", "gh");
  const fakeBinDir = NodePath.join(baseDir, "fake-bin");

  await Promise.all([
    NodeFSP.mkdir(fakeAppData, { recursive: true }),
    NodeFSP.mkdir(fakeLocalAppData, { recursive: true }),
    NodeFSP.mkdir(NodePath.join(claudeDir, "projects", "prism-ui"), { recursive: true }),
    NodeFSP.mkdir(codexDir, { recursive: true }),
    NodeFSP.mkdir(ghConfigDir, { recursive: true }),
    NodeFSP.mkdir(fakeBinDir, { recursive: true }),
  ]);

  if (includeUsageLogs) {
    await NodeFSP.writeFile(
      NodePath.join(claudeDir, "projects", "prism-ui", "session-01.jsonl"),
      buildSyntheticClaudeTranscriptJsonl(Date.now()),
      "utf8",
    );
  }

  // Cross-platform fake gh CLI shim so no real host gh credentials are ever read.
  const ghCmd = `@echo off\r\nif "%1"=="auth" (\r\n  if "%2"=="token" (\r\n    echo ghp_promoFixtureToken000000000000000000\r\n    exit /b 0\r\n  )\r\n  if "%2"=="status" (\r\n    echo github.com\r\n    echo   Logged in to github.com account glass-demo\r\n    exit /b 0\r\n  )\r\n)\r\nexit /b 0\r\n`;
  await NodeFSP.writeFile(NodePath.join(fakeBinDir, "gh.cmd"), ghCmd, "utf8");

  return { fakeHome, fakeAppData, fakeLocalAppData, claudeDir, codexDir, ghConfigDir, fakeBinDir };
}

async function writeIsolatedSettings(baseDir, quotaPort, attachQuotaSource) {
  const userdataDir = NodePath.join(baseDir, "userdata");
  await NodeFSP.mkdir(userdataDir, { recursive: true });
  const settings = {
    defaultModelSelection: { instanceId: "claudeAgent", model: "claude-sonnet-4-6" },
    providerInstances: {
      claudeAgent: { driver: "claudeAgent", enabled: true, usageAccess: "allowed" },
      codex: { driver: "codex", enabled: true, usageAccess: "allowed" },
      antigravity: { driver: "antigravity", enabled: true, usageAccess: "allowed" },
      cursor: { driver: "cursor", enabled: false, usageAccess: "denied" },
      grok: { driver: "grok", enabled: false, usageAccess: "denied" },
      muse: { driver: "muse", enabled: false, usageAccess: "denied" },
      pi: { driver: "pi", enabled: false, usageAccess: "denied" },
      opencode: { driver: "opencode", enabled: false, usageAccess: "denied" },
    },
    ...(attachQuotaSource
      ? {
          usageLimitSources: {
            "studio-quotas": {
              kind: "http",
              label: "Studio Quotas",
              url: `http://127.0.0.1:${quotaPort}/quota`,
              managementKey: "",
              enabled: true,
            },
          },
        }
      : {}),
  };
  await NodeFSP.writeFile(
    NodePath.join(userdataDir, "settings.json"),
    JSON.stringify(settings, null, 2),
    "utf8",
  );
}

function buildIsolatedServerEnv(environment, fakeDirs) {
  const existingNodeOptions = NodeProcess.env.NODE_OPTIONS?.trim();
  const preloadFlag = `--import=${MOCK_GITHUB_PRELOAD_URL}`;
  const env = {
    ...NodeProcess.env,
    PATH: `${fakeDirs.fakeBinDir}${NodePath.delimiter}${NodeProcess.env.PATH ?? ""}`,
    HOME: fakeDirs.fakeHome,
    USERPROFILE: fakeDirs.fakeHome,
    APPDATA: fakeDirs.fakeAppData,
    LOCALAPPDATA: fakeDirs.fakeLocalAppData,
    CLAUDE_CONFIG_DIR: fakeDirs.claudeDir,
    CODEX_HOME: fakeDirs.codexDir,
    GH_CONFIG_DIR: fakeDirs.ghConfigDir,
    GH_TOKEN: "ghp_promoFixtureToken000000000000000000",
    GITHUB_TOKEN: "ghp_promoFixtureToken000000000000000000",
    T3CODE_ENVIRONMENT_LABEL: environment.label,
    T3CODE_ENVIRONMENT_MACHINE_KIND: environment.machine,
    NODE_OPTIONS: existingNodeOptions ? `${existingNodeOptions} ${preloadFlag}` : preloadFlag,
    NODE_DISABLE_COMPILE_CACHE: "1",
    NO_COLOR: "1",
  };
  delete env.JAVA_TOOL_OPTIONS;
  return env;
}

function spawnServer({ baseDir, workspaceRoot, port, host, env }) {
  const child = NodeChildProcess.spawn(
    NodeProcess.execPath,
    [
      "apps/server/src/bin.ts",
      "serve",
      "--host",
      host,
      "--port",
      String(port),
      "--base-dir",
      baseDir,
      "--no-browser",
      "--log-level",
      "error",
      workspaceRoot,
    ],
    {
      cwd: REPO_ROOT,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stdout?.on("data", () => {});
  child.stderr?.on("data", (chunk) => {
    const text = chunk.toString("utf8").trim();
    if (text) NodeProcess.stderr.write(`[promo-server:${port}] ${text}\n`);
  });
  child.once("exit", (code, signal) => {
    if (code !== 0 && code !== null) {
      NodeProcess.stderr.write(
        `[promo-server:${port}] exited unexpectedly (code=${code}, signal=${signal})\n`,
      );
    }
  });
  return child;
}

async function issuePairingCredential(baseDir, env) {
  const { stdout } = await execFile(
    NodeProcess.execPath,
    [
      "apps/server/src/bin.ts",
      "auth",
      "pairing",
      "create",
      "--base-dir",
      baseDir,
      "--ttl",
      "1h",
      "--json",
    ],
    { cwd: REPO_ROOT, env },
  );
  const start = stdout.indexOf("{");
  const end = stdout.lastIndexOf("}");
  if (start === -1 || end < start) {
    throw new Error(`Pairing credential command did not return JSON: ${stdout}`);
  }
  const parsed = JSON.parse(stdout.slice(start, end + 1));
  if (!parsed.credential) throw new Error("Missing credential in pairing output.");
  return parsed.credential;
}

export async function startPromoStaging({ outDir, host = "0.0.0.0", reuseStage = false }) {
  const rootDir = NodePath.resolve(outDir);
  await NodeFSP.mkdir(rootDir, { recursive: true });

  // 1. Local HTTP quota server for fictional Usage -> Limits & Widgets
  const quotaPort = await reserveAvailablePort();
  const quotaServer = NodeHttp.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(buildSyntheticQuotaResponse(Date.now())));
  });
  await new Promise((resolve) => quotaServer.listen(quotaPort, "127.0.0.1", resolve));

  const children = [];
  const startedEnvironments = [];
  const now = Date.now();

  const cleanup = async () => {
    quotaServer.close();
    await Promise.all(children.map((child) => stopProcess(child)));
  };

  try {
    const bootUntilReady = async ({ baseDir, workspaceRoot, env, label, maxAttempts = 5 }) => {
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        const port = await reserveAvailablePort();
        const server = spawnServer({ baseDir, workspaceRoot, port, host, env });
        children.push(server);
        try {
          await waitForEnvironmentReady(port, label, server);
          return { port, server };
        } catch (err) {
          await stopProcess(server);
          if (attempt >= maxAttempts) throw err;
          NodeProcess.stderr.write(
            `[promo-stage] ${label} attempt ${attempt}/${maxAttempts} failed (${err instanceof Error ? err.message : String(err)}); retrying...\n`,
          );
          await delay(600);
        }
      }
      throw new Error(`${label} failed after ${maxAttempts} attempts.`);
    };

    const envConfigs = [];
    for (const [envIndex, environment] of PROMO_ENVIRONMENTS.entries()) {
      const projectIds = new Set(environment.projectIds);
      const projects = PROMO_PROJECTS.filter((p) => projectIds.has(p.id));
      const threads = PROMO_THREADS.filter((t) => projectIds.has(t.projectId));
      const primaryProject = projects[0];

      const baseDir = NodePath.join(rootDir, "environments", environment.id);
      const workspaceBase = NodePath.join(baseDir, "workspace");
      const workspaceRoots = new Map(
        projects.map((p) => [p.id, NodePath.join(workspaceBase, p.directory)]),
      );
      const primaryRoot = workspaceRoots.get(primaryProject.id);
      const dbPath = NodePath.join(baseDir, "userdata", "statev2.sqlite");

      const canReuse = reuseStage && hasSeedableSchema(dbPath);
      const fakeDirs = await createIsolatedFakeHome(baseDir, envIndex === 0);
      await writeIsolatedSettings(baseDir, quotaPort, envIndex === 0);
      const serverEnv = buildIsolatedServerEnv(environment, fakeDirs);

      if (!canReuse) {
        await NodeFSP.rm(baseDir, { recursive: true, force: true });
        await createIsolatedFakeHome(baseDir, envIndex === 0);
        await writeIsolatedSettings(baseDir, quotaPort, envIndex === 0);
        for (const project of projects) {
          await seedProjectWorkspace(workspaceRoots.get(project.id), project);
        }

        const { server: bootServer } = await bootUntilReady({
          baseDir,
          workspaceRoot: primaryRoot,
          env: serverEnv,
          label: `${environment.label} initial boot`,
        });
        await waitForSeedableSchema(dbPath);
        await stopProcess(bootServer);
        await delay(300);
        seedEnvironmentDb(dbPath, workspaceRoots, projects, threads, now);

        if (projectIds.has("prism-ui")) {
          const termDir = NodePath.join(baseDir, "userdata", "logs", "terminals");
          await NodeFSP.mkdir(termDir, { recursive: true });
          const safeId = Buffer.from(PROMO_PRIMARY_THREAD_ID).toString("base64url");
          await NodeFSP.writeFile(
            NodePath.join(termDir, `terminal_${safeId}.log`),
            PROMO_TERMINAL_BUFFER,
            "utf8",
          );
        }
      }

      const { port: seededPort } = await bootUntilReady({
        baseDir,
        workspaceRoot: primaryRoot,
        env: serverEnv,
        label: `${environment.label} seeded server`,
      });

      const environmentId = await waitForFileContent(
        NodePath.join(baseDir, "userdata", "environment-id"),
        `${environment.label} environment-id`,
      );
      const credential = await issuePairingCredential(baseDir, serverEnv);
      const pairingUrl = `http://10.0.2.2:${seededPort}/#token=${encodeURIComponent(credential)}`;
      NodeProcess.stdout.write(
        `[promo-stage] Ready: ${environment.label} (port ${seededPort}${canReuse ? ", reused" : ""})\n`,
      );

      envConfigs.push({ baseDir, port: seededPort, serverEnv });
      startedEnvironments.push({
        id: environment.id,
        label: environment.label,
        machine: environment.machine,
        environmentId,
        port: seededPort,
        baseDir,
        pairingUrl,
      });
    }

    const refreshPairingUrls = async () => {
      const fresh = [];
      for (const cfg of envConfigs) {
        const cred = await issuePairingCredential(cfg.baseDir, cfg.serverEnv);
        fresh.push(`http://10.0.2.2:${cfg.port}/#token=${encodeURIComponent(cred)}`);
      }
      return fresh;
    };

    const widgetSnapshots = buildSyntheticWidgetSnapshots(Date.now());
    const stageInfo = {
      generatedAt: new Date().toISOString(),
      quotaPort,
      environments: startedEnvironments,
      pairingUrls: startedEnvironments.map((e) => e.pairingUrl),
      widgetSnapshots,
    };
    const stagePath = NodePath.join(rootDir, "stage.json");
    await NodeFSP.writeFile(stagePath, JSON.stringify(stageInfo, null, 2), "utf8");
    return { stageInfo, stagePath, refreshPairingUrls, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

if (import.meta.main) {
  const outArg = NodeProcess.argv[2];
  if (!outArg) {
    NodeProcess.stderr.write("Usage: node serve.mjs <out-dir>\n");
    NodeProcess.exit(2);
  }
  const { stageInfo, cleanup } = await startPromoStaging({ outDir: outArg });
  NodeProcess.stdout.write(
    `PROMO_STAGE_READY ${JSON.stringify({
      quotaPort: stageInfo.quotaPort,
      environments: stageInfo.environments.map((e) => ({
        label: e.label,
        port: e.port,
        environmentId: e.environmentId,
      })),
    })}\n`,
  );
  const shutdown = async () => {
    await cleanup();
    NodeProcess.exit(0);
  };
  NodeProcess.on("SIGINT", shutdown);
  NodeProcess.on("SIGTERM", shutdown);
  await new Promise(() => {});
}
