import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  INITIAL_TERMINAL_OUTPUT_CURSOR,
  readTerminalOutputUpdate,
  resolveSystemMonitorCwd,
  type SystemMonitorTerminalAtoms,
} from "@t3tools/client-runtime/state/terminal";
import {
  ThreadId,
  type EnvironmentId,
  type ProjectId,
  type RunId,
} from "@t3tools/contracts/baseSchemas";
import type { ExecutionEnvironmentPlatformOs } from "@t3tools/contracts/environment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import type { ServerConfig } from "@t3tools/contracts/server";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useEffect, useState } from "react";

import {
  EMPTY_MOBILE_PROMPT_SUGGESTIONS,
  buildClientPromptSuggestionPrompt,
  parseClientPromptSuggestionsResult,
  pickClientPromptSuggestionCliCandidates,
  resolveSuggestionLanguage,
  shouldGenerateClientPromptSuggestion,
  type ClientPromptSuggestionCliCandidate,
  type MobilePromptSuggestion,
  type MobilePromptSuggestionLanguage,
  type SupportedSuggestionLocale,
} from "./mobile-prompt-suggestion";

export const CLIENT_PROMPT_SUGGESTION_GRACE_MS = 2_200;
export const CLIENT_PROMPT_SUGGESTION_NO_SERVER_GRACE_MS = 250;
export const CLIENT_PROMPT_SUGGESTION_TIMEOUT_MS = 18_000;
export const CLIENT_PROMPT_SUGGESTION_RETRY_COOLDOWN_MS = 45_000;
const CLIENT_PROMPT_SUGGESTION_ATTEMPT_TIMEOUT_MS = 14_000;
const CLIENT_PROMPT_SUGGESTION_CACHE_LIMIT = 128;
const CLIENT_PROMPT_SUGGESTION_THREAD_ID = ThreadId.make("__glasscode_prompt_suggestion__");
const SHELL_READY_FALLBACK_MS = 450;
const SUBSHELL_SETTLE_MS = 180;
const CHUNK_CHARS = 200;
const CHUNK_PACING_MS = 10;

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_LOOKUP = (() => {
  const table = new Int16Array(128).fill(-1);
  for (let index = 0; index < BASE64_ALPHABET.length; index += 1) {
    table[BASE64_ALPHABET.charCodeAt(index)] = index;
  }
  return table;
})();

const ANSI_ESCAPE_RE = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
const WHITESPACE_RE = /\s+/g;
const UNSAFE_SHELL_CHARS_RE = /[\0\r\n]/;

export type ClientPromptSuggestionOs = ExecutionEnvironmentPlatformOs;

let terminalSessionSeq = 0;

/** Pure UTF-8 to Base64 encoder that handles CJK/emoji identically across Hermes and Node. */
export function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let output = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index]!;
    const b = index + 1 < bytes.length ? bytes[index + 1]! : 0;
    const c = index + 2 < bytes.length ? bytes[index + 2]! : 0;
    const triple = (a << 16) | (b << 8) | c;
    output += BASE64_ALPHABET[(triple >> 18) & 63];
    output += BASE64_ALPHABET[(triple >> 12) & 63];
    output += index + 1 < bytes.length ? BASE64_ALPHABET[(triple >> 6) & 63] : "=";
    output += index + 2 < bytes.length ? BASE64_ALPHABET[triple & 63] : "=";
  }
  return output;
}

/** Pure Base64 to UTF-8 decoder that ignores whitespace/line breaks and rejects invalid characters. */
export function decodeUtf8Base64(encoded: string): string | null {
  const clean = encoded.replace(WHITESPACE_RE, "");
  if (clean.length === 0) return "";
  if (clean.length % 4 !== 0) return null;
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  const out = new Uint8Array((clean.length / 4) * 3 - padding);
  let outIndex = 0;
  for (let index = 0; index < clean.length; index += 4) {
    const c0 = clean.charCodeAt(index);
    const c1 = clean.charCodeAt(index + 1);
    const c2 = clean.charCodeAt(index + 2);
    const c3 = clean.charCodeAt(index + 3);
    const v0 = c0 < 128 ? BASE64_LOOKUP[c0]! : -1;
    const v1 = c1 < 128 ? BASE64_LOOKUP[c1]! : -1;
    const v2 = c2 === 61 ? 0 : c2 < 128 ? BASE64_LOOKUP[c2]! : -1;
    const v3 = c3 === 61 ? 0 : c3 < 128 ? BASE64_LOOKUP[c3]! : -1;
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return null;
    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    out[outIndex++] = (triple >> 16) & 255;
    if (c2 !== 61 && outIndex < out.length) out[outIndex++] = (triple >> 8) & 255;
    if (c3 !== 61 && outIndex < out.length) out[outIndex++] = triple & 255;
  }
  try {
    return new TextDecoder("utf-8", { fatal: false }).decode(out);
  } catch {
    return null;
  }
}

function posixSingleQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function psSingleQuote(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function chunkBase64Lines(encoded: string, suffix: "\r" | "\n"): string[] {
  const chunks: string[] = [];
  for (let offset = 0; offset < encoded.length; offset += CHUNK_CHARS) {
    chunks.push(`${encoded.slice(offset, offset + CHUNK_CHARS)}${suffix}`);
  }
  return chunks;
}

function buildPosixRunnerScript(input: {
  readonly candidate: ClientPromptSuggestionCliCandidate;
  readonly prompt: string;
  readonly nonce: string;
}): string {
  const { candidate, prompt, nonce } = input;
  const promptChunks = chunkBase64Lines(encodeUtf8Base64(prompt), "\n").join("");
  const bin = posixSingleQuote(candidate.binaryPath);
  const model = posixSingleQuote(candidate.model);
  const envPrefix =
    candidate.homePath === null
      ? ""
      : candidate.driver === "claudeAgent"
        ? `CLAUDE_CONFIG_DIR=${posixSingleQuote(candidate.homePath)} `
        : `CODEX_HOME=${posixSingleQuote(candidate.homePath)} `;

  const runCli =
    candidate.driver === "claudeAgent"
      ? [
          `printf '%s' '{"disableAllHooks":true}' > "$__cfg"`,
          `printf '%s' '{"mcpServers":{}}' > "$__mcp"`,
          `set -- -p --output-format json --model ${model} --tools '' --disable-slash-commands ${
            candidate.supportsNoSessionPersistence ? "--no-session-persistence " : ""
          }--permission-mode dontAsk --settings "$__cfg"`,
          `if [ ! -f '/Library/Application Support/ClaudeCode/managed-mcp.json' ] && [ ! -f '/etc/claude-code/managed-mcp.json' ]; then`,
          `  set -- "$@" --strict-mcp-config --mcp-config "$__mcp"`,
          `fi`,
          `${envPrefix}${bin} "$@" < "$__in" > "$__out" 2>/dev/null`,
        ].join("\n")
      : [
          `__mcps=$(${envPrefix}${bin} -c 'features.connectors=false' -c 'features.plugins=false' -c 'features.apps=false' mcp list --json 2>/dev/null)`,
          `__mcp_off=""`,
          `if [ -n "$__mcps" ]; then`,
          `  if command -v node >/dev/null 2>&1; then`,
          `    __mcp_off=$(printf '%s' "$__mcps" | node -e 'try{const d=JSON.parse(require("fs").readFileSync(0,"utf8"));const n=d.filter(s=>s&&s.enabled&&typeof s.name==="string").map(s=>JSON.stringify(s.name)+"={enabled=false}");if(n.length)process.stdout.write("mcp_servers={"+n.join(",")+"}");}catch{}' 2>/dev/null)`,
          `  elif command -v python3 >/dev/null 2>&1; then`,
          `    __mcp_off=$(printf '%s' "$__mcps" | python3 -c 'import json,sys; d=json.load(sys.stdin); n=[json.dumps(s["name"])+"={enabled=false}" for s in d if isinstance(s,dict) and s.get("enabled") and isinstance(s.get("name"),str)]; print("mcp_servers={"+",".join(n)+"}") if n else None' 2>/dev/null)`,
          `  fi`,
          `fi`,
          `set -- exec --ephemeral --skip-git-repo-check -s read-only --model ${model} -c 'model_reasoning_effort="low"' -c 'features.codex_hooks=false' -c 'features.hooks=false' -c 'features.connectors=false' -c 'features.plugins=false' -c 'features.apps=false'`,
          `if [ -n "$__mcp_off" ]; then`,
          `  set -- "$@" -c "$__mcp_off"`,
          `fi`,
          `${envPrefix}${bin} "$@" -o "$__out" - < "$__in" >/dev/null 2>&1`,
        ].join("\n");

  return [
    `__d=$(mktemp -d "\${TMPDIR:-/tmp}/gcps.XXXXXX") || exit 1`,
    `trap 'rm -rf "$__d"' EXIT INT TERM HUP`,
    `__b="$__d/p.b64"; __in="$__d/p.txt"; __out="$__d/o.txt"; __cfg="$__d/c.json"; __mcp="$__d/m.json"`,
    `cat <<'__GCPS_PROMPT__' > "$__b"`,
    promptChunks.trimEnd(),
    `__GCPS_PROMPT__`,
    `(base64 -d < "$__b" 2>/dev/null || base64 -D < "$__b") > "$__in"`,
    `unset CLAUDECODE CLAUDE_CODE_SESSION_ID CLAUDE_CODE_HOST_SESSION_ID CLAUDE_CODE_CHILD_SESSION CLAUDE_CODE_ENTRYPOINT ELECTRON_RUN_AS_NODE`,
    `cd "$__d" || exit 1`,
    runCli,
    `__rc=$?`,
    `if [ "$__rc" -eq 0 ] && [ -s "$__out" ]; then`,
    `  printf '\\n%s%s\\n' '@@GCPS:' '${nonce}:'`,
    `  base64 < "$__out"`,
    `  printf '\\n%s\\n' ':SPCG@@'`,
    `else`,
    `  printf '\\n%s%sERR:%s%s\\n' '@@GCPS:' '${nonce}:' "$__rc" ':SPCG@@'`,
    `fi`,
  ].join("\n");
}

function buildWindowsRunnerScript(input: {
  readonly candidate: ClientPromptSuggestionCliCandidate;
  readonly prompt: string;
  readonly nonce: string;
}): string {
  const { candidate, prompt, nonce } = input;
  const promptB64 = encodeUtf8Base64(prompt);
  const bin = psSingleQuote(candidate.binaryPath);
  const model = psSingleQuote(candidate.model);
  const homeLine =
    candidate.homePath === null
      ? ""
      : candidate.driver === "claudeAgent"
        ? `$env:CLAUDE_CONFIG_DIR=${psSingleQuote(candidate.homePath)}`
        : `$env:CODEX_HOME=${psSingleQuote(candidate.homePath)}`;

  const runCli =
    candidate.driver === "claudeAgent"
      ? [
          `[IO.File]::WriteAllText($__cfg,'{"disableAllHooks":true}',$__utf8)`,
          `[IO.File]::WriteAllText($__mcp,'{"mcpServers":{}}',$__utf8)`,
          `$__args=@('-p','--output-format','json','--model',${model},'--tools','','--disable-slash-commands',${
            candidate.supportsNoSessionPersistence ? "'--no-session-persistence'," : ""
          }'--permission-mode','dontAsk','--settings',$__cfg)`,
          `if(-not (Test-Path 'C:\\Program Files\\ClaudeCode\\managed-mcp.json')){$__args+=@('--strict-mcp-config','--mcp-config',$__mcp)}`,
          `$__res=($__p | & ${bin} @__args 2>$null | Out-String)`,
          `$__rc=$LASTEXITCODE`,
          `if($__res){[IO.File]::WriteAllText($__out,$__res,$__utf8)}`,
        ].join("\n")
      : [
          `$__mcpList=(& ${bin} -c 'features.connectors=false' -c 'features.plugins=false' -c 'features.apps=false' mcp list --json 2>$null | Out-String)`,
          `$__mcpOff=$null`,
          `if($__mcpList){try{$__sv=@($__mcpList|ConvertFrom-Json|Where-Object{$_.enabled -and $_.name}|ForEach-Object{$__n=[string]$_.name;if($__n -match "['\\r\\n]"){((ConvertTo-Json $__n -Compress) -replace '(\\\\*)\\"','$1$1\\"')+'={enabled=false}'}else{"'"+$__n+"'={enabled=false}"}});if($__sv.Count -gt 0){$__mcpOff='mcp_servers={'+($__sv -join ',')+'}'}}catch{}}`,
          `$__args=@('exec','--ephemeral','--skip-git-repo-check','-s','read-only','--model',${model},'-c',"model_reasoning_effort='low'",'-c','features.codex_hooks=false','-c','features.hooks=false','-c','features.connectors=false','-c','features.plugins=false','-c','features.apps=false')`,
          `if($__mcpOff){$__args+=@('-c',$__mcpOff)}`,
          `$__args+=@('-o',$__out,'-')`,
          `$__p | & ${bin} @__args *> $null`,
          `$__rc=$LASTEXITCODE`,
        ].join("\n");

  return [
    `$ErrorActionPreference='SilentlyContinue'`,
    `$ProgressPreference='SilentlyContinue'`,
    `$__utf8=New-Object Text.UTF8Encoding($false)`,
    `[Console]::InputEncoding=$__utf8`,
    `[Console]::OutputEncoding=$__utf8`,
    `$OutputEncoding=$__utf8`,
    `$__d=Join-Path ([IO.Path]::GetTempPath()) ('gcps-'+[Guid]::NewGuid().ToString('N'))`,
    `New-Item -ItemType Directory -Path $__d -Force|Out-Null`,
    `try{`,
    `$__out=Join-Path $__d 'o.txt'`,
    `$__cfg=Join-Path $__d 'c.json'`,
    `$__mcp=Join-Path $__d 'm.json'`,
    `$__p=$__utf8.GetString([Convert]::FromBase64String('${promptB64}'))`,
    `Remove-Item Env:CLAUDECODE,Env:CLAUDE_CODE_SESSION_ID,Env:CLAUDE_CODE_HOST_SESSION_ID,Env:CLAUDE_CODE_CHILD_SESSION,Env:CLAUDE_CODE_ENTRYPOINT,Env:ELECTRON_RUN_AS_NODE -EA 0`,
    homeLine,
    `Push-Location $__d`,
    `try{`,
    runCli,
    `}finally{Pop-Location}`,
    `if($__rc -eq 0 -and (Test-Path $__out) -and (Get-Item $__out).Length -gt 0){`,
    `$__b=[Convert]::ToBase64String([IO.File]::ReadAllBytes($__out))`,
    `$__w=[regex]::Replace($__b,'.{180}','$0'+[Environment]::NewLine)`,
    `[Console]::Out.WriteLine(('@@GCPS:'+'${nonce}:')+[Environment]::NewLine+$__w+[Environment]::NewLine+':SPCG@@')`,
    `}else{`,
    `[Console]::Out.WriteLine(('@@GCPS:'+'${nonce}:ERR:'+$__rc)+':SPCG@@')`,
    `}`,
    `[Console]::Out.Flush()`,
    `}finally{Remove-Item $__d -Recurse -Force -EA 0}`,
  ]
    .filter((line) => line.length > 0)
    .join("\n");
}

export interface ClientSuggestionTerminalPlan {
  readonly launchCommand: string;
  readonly bodyChunks: readonly string[];
}

/**
 * Builds short ASCII terminal write chunks that run a documented local CLI (`claude` or `codex`)
 * ephemerally in a temporary directory and frame its UTF-8 Base64 output with `nonce`.
 */
export function buildClientSuggestionTerminalPlan(input: {
  readonly os: ClientPromptSuggestionOs;
  readonly candidate: ClientPromptSuggestionCliCandidate;
  readonly prompt: string;
  readonly nonce: string;
}): ClientSuggestionTerminalPlan | null {
  const { os, candidate, prompt, nonce } = input;
  if (os !== "darwin" && os !== "linux" && os !== "windows") return null;
  if (!/^[a-z0-9]{6,24}$/i.test(nonce)) return null;
  if (
    UNSAFE_SHELL_CHARS_RE.test(candidate.binaryPath) ||
    UNSAFE_SHELL_CHARS_RE.test(candidate.model) ||
    (candidate.homePath !== null && UNSAFE_SHELL_CHARS_RE.test(candidate.homePath))
  ) {
    return null;
  }

  if (os === "windows") {
    const scriptB64 = encodeUtf8Base64(buildWindowsRunnerScript({ candidate, prompt, nonce }));
    return {
      launchCommand: `$__gs='';while(($__l=[Console]::In.ReadLine()) -ne '.'){$__gs+=$__l}\r`,
      bodyChunks: [
        ...chunkBase64Lines(scriptB64, "\r"),
        ".\r",
        `$__d=Join-Path ([IO.Path]::GetTempPath()) ('gcps-run-'+[Guid]::NewGuid().ToString('N'));New-Item -ItemType Directory -Path $__d -Force|Out-Null;$__s=Join-Path $__d 'r.ps1';try{[IO.File]::WriteAllBytes($__s,[Convert]::FromBase64String($__gs));powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File $__s}finally{Remove-Item $__d -Recurse -Force -EA 0}\r`,
      ],
    };
  }

  const scriptB64 = encodeUtf8Base64(buildPosixRunnerScript({ candidate, prompt, nonce }));
  return {
    launchCommand: `unset HISTFILE 2>/dev/null; exec /bin/sh\r`,
    bodyChunks: [
      `__f=$(mktemp "\${TMPDIR:-/tmp}/gcps.XXXXXX") && cat <<'__GCPS_S__' > "$__f"\r`,
      ...chunkBase64Lines(scriptB64, "\r"),
      `__GCPS_S__\r`,
      `(base64 -d < "$__f" 2>/dev/null || base64 -D < "$__f") > "$__f.sh" && /bin/sh "$__f.sh"; rm -f "$__f" "$__f.sh"; exit 0\r`,
    ],
  };
}

export type ExtractedClientSuggestionFrame =
  | { readonly kind: "ok"; readonly output: string }
  | { readonly kind: "error"; readonly code: string };

/** Extracts a completed `@@GCPS:<nonce>:...:SPCG@@` response frame from raw PTY output. */
export function extractClientSuggestionFrame(
  rawText: string,
  nonce: string,
): ExtractedClientSuggestionFrame | null {
  const clean = rawText.replace(ANSI_ESCAPE_RE, "");
  const startMarker = `@@GCPS:${nonce}:`;
  const start = clean.indexOf(startMarker);
  if (start === -1) return null;
  const end = clean.indexOf(":SPCG@@", start + startMarker.length);
  if (end === -1) return null;
  const body = clean.slice(start + startMarker.length, end).trim();
  if (body.startsWith("ERR:")) {
    return { kind: "error", code: body.slice(4).trim() || "1" };
  }
  const decoded = decodeUtf8Base64(body);
  if (decoded === null) {
    return { kind: "error", code: "decode" };
  }
  return { kind: "ok", output: decoded };
}

export type ClientPromptSuggestionFailureReason =
  | "aborted"
  | "terminal-permission-denied"
  | "no-cli-provider"
  | "timeout"
  | "error";

export type ClientPromptSuggestionOutcome =
  | { readonly status: "ready"; readonly suggestions: readonly MobilePromptSuggestion[] }
  | { readonly status: "empty" }
  | { readonly status: "failed"; readonly reason: ClientPromptSuggestionFailureReason };

export type ClientPromptSuggestionCacheEntry =
  | { readonly status: "ready"; readonly suggestions: readonly MobilePromptSuggestion[] }
  | { readonly status: "empty" };

export interface ClientPromptSuggestionCache {
  readonly peek: (key: string) => ClientPromptSuggestionCacheEntry | undefined;
  readonly get: (key: string) => ClientPromptSuggestionCacheEntry | undefined;
  readonly set: (key: string, entry: ClientPromptSuggestionCacheEntry) => void;
  readonly clear: () => void;
  readonly size: () => number;
}

export function createClientPromptSuggestionCache(
  maxEntries = CLIENT_PROMPT_SUGGESTION_CACHE_LIMIT,
): ClientPromptSuggestionCache {
  const entries = new Map<string, ClientPromptSuggestionCacheEntry>();
  return {
    peek: (key) => entries.get(key),
    get: (key) => {
      const value = entries.get(key);
      if (value === undefined) return undefined;
      entries.delete(key);
      entries.set(key, value);
      return value;
    },
    set: (key, entry) => {
      entries.delete(key);
      entries.set(key, entry);
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
    },
    clear: () => {
      entries.clear();
    },
    size: () => entries.size,
  };
}

export function clientPromptSuggestionCacheKey(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly language: SupportedSuggestionLocale;
  readonly canOperateTerminal?: boolean;
  readonly providerFingerprint?: string;
  readonly promptSuggestionModelSelection?: ModelSelection | null;
}): string {
  const selectionKey =
    input.promptSuggestionModelSelection == null
      ? "auto"
      : `${input.promptSuggestionModelSelection.instanceId}:${input.promptSuggestionModelSelection.model}`;
  return [
    input.environmentId,
    input.threadId,
    input.runId,
    input.language,
    input.canOperateTerminal === undefined ? "perm?" : input.canOperateTerminal ? "perm1" : "perm0",
    input.providerFingerprint ?? "",
    selectionKey,
  ].join("\0");
}

export type ClientPromptSuggestionRunner = (input: {
  readonly candidate: ClientPromptSuggestionCliCandidate;
  readonly prompt: string;
  readonly signal: AbortSignal;
  readonly timeoutMs: number;
}) => Promise<string | null>;

export interface ClientPromptSuggestionRuntime {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly terminalAtoms: SystemMonitorTerminalAtoms;
  readonly canOperateTerminal: (environmentId: EnvironmentId) => boolean;
  readonly subscribeCanOperateTerminal?: (
    environmentId: EnvironmentId,
    onChange: () => void,
  ) => () => void;
  readonly readServerConfig: (environmentId: EnvironmentId) => ServerConfig | null | undefined;
  readonly readWorkspaceRoots: (environmentId: EnvironmentId) => readonly string[];
  readonly hasDraftText: (draftKey: string) => boolean;
  readonly subscribeDraftHasText?: (draftKey: string, onChange: () => void) => () => void;
}

export interface GenerateClientPromptSuggestionsInput {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId | null;
  readonly runId: RunId;
  readonly serverConfig: ServerConfig;
  readonly latestUserText: string;
  readonly latestAssistantText: string;
  readonly language: SupportedSuggestionLocale;
  readonly signal: AbortSignal;
  readonly timeoutMs?: number;
  readonly runner?: ClientPromptSuggestionRunner;
  readonly runtime?: ClientPromptSuggestionRuntime;
}

function makeNonce(): string {
  terminalSessionSeq += 1;
  const random = Math.floor(Math.random() * 0xffff_ffff).toString(36);
  return `${terminalSessionSeq.toString(36)}${random}`
    .replace(/[^a-z0-9]/gi, "")
    .slice(0, 12)
    .padEnd(8, "0");
}

function waitWithAbort(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function runTerminalOneShotSuggestion(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly terminalAtoms: SystemMonitorTerminalAtoms;
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly os: ClientPromptSuggestionOs;
  readonly candidate: ClientPromptSuggestionCliCandidate;
  readonly prompt: string;
  readonly signal: AbortSignal;
  readonly timeoutMs: number;
}): Promise<string | null> {
  const nonce = makeNonce();
  const plan = buildClientSuggestionTerminalPlan({
    os: input.os,
    candidate: input.candidate,
    prompt: input.prompt,
    nonce,
  });
  if (!plan || input.signal.aborted) return null;

  const target = {
    threadId: CLIENT_PROMPT_SUGGESTION_THREAD_ID,
    terminalId: `prompt-suggestion-${nonce}`,
  };
  let openedTerminal = false;
  let unsubscribe: (() => void) | null = null;
  let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
  let shellFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  let settled = false;

  const closeTerminalNow = () => {
    if (!openedTerminal) return;
    openedTerminal = false;
    void runAtomCommand(
      input.registry,
      input.terminalAtoms.close,
      { environmentId: input.environmentId, input: { ...target, deleteHistory: true } },
      { reportFailure: false },
    );
  };

  try {
    const opened = await runAtomCommand(
      input.registry,
      input.terminalAtoms.open,
      {
        environmentId: input.environmentId,
        input: { ...target, cwd: input.cwd, cols: 500, rows: 12 },
      },
      { reportFailure: false },
    );
    if (opened._tag === "Success") {
      openedTerminal = true;
    }
    if (opened._tag !== "Success" || input.signal.aborted) {
      return null;
    }

    let cursor = INITIAL_TERMINAL_OUTPUT_CURSOR;
    let buffer = "";
    let completedFrame: ExtractedClientSuggestionFrame | null = null;
    let resolveShellReady: (() => void) | null = null;
    const shellReady = new Promise<void>((resolve) => {
      resolveShellReady = resolve;
    });
    let resolveFrame: ((frame: ExtractedClientSuggestionFrame | null) => void) | null = null;
    const framePromise = new Promise<ExtractedClientSuggestionFrame | null>((resolve) => {
      resolveFrame = resolve;
    });

    const finish = (frame: ExtractedClientSuggestionFrame | null) => {
      if (settled) return;
      settled = true;
      completedFrame = frame;
      resolveShellReady?.();
      resolveFrame?.(frame);
    };

    const onAbort = () => finish(null);
    input.signal.addEventListener("abort", onAbort, { once: true });

    try {
      shellFallbackTimer = setTimeout(() => resolveShellReady?.(), SHELL_READY_FALLBACK_MS);
      timeoutTimer = setTimeout(() => finish(null), input.timeoutMs);

      const observeAtom = input.terminalAtoms.observe({
        environmentId: input.environmentId,
        input: target,
      });
      unsubscribe = input.registry.subscribe(observeAtom, (result) => {
        if (settled || !AsyncResult.isSuccess(result)) return;
        const update = readTerminalOutputUpdate(result.value.output, cursor);
        cursor = update.cursor;
        if (update.type === "none") return;
        resolveShellReady?.();
        buffer = update.type === "reset" ? update.data : buffer + update.data;
        if (buffer.length > 262_144) {
          buffer = buffer.slice(-131_072);
        }
        const frame = extractClientSuggestionFrame(buffer, nonce);
        if (frame !== null) {
          finish(frame);
        }
      });

      await shellReady;
      if (input.signal.aborted) return null;
      if (settled) {
        const frame = completedFrame as ExtractedClientSuggestionFrame | null;
        return frame?.kind === "ok" ? frame.output : null;
      }

      const launched = await runAtomCommand(
        input.registry,
        input.terminalAtoms.write,
        { environmentId: input.environmentId, input: { ...target, data: plan.launchCommand } },
        { reportFailure: false },
      );
      if (launched._tag !== "Success" || input.signal.aborted) return null;

      const settledOk = await waitWithAbort(SUBSHELL_SETTLE_MS, input.signal);
      if (!settledOk) return null;

      for (const chunk of plan.bodyChunks) {
        if (settled || input.signal.aborted) break;
        const written = await runAtomCommand(
          input.registry,
          input.terminalAtoms.write,
          { environmentId: input.environmentId, input: { ...target, data: chunk } },
          { reportFailure: false },
        );
        if (written._tag !== "Success" || input.signal.aborted) return null;
        if (settled) break;
        if (plan.bodyChunks.length > 2) {
          const paced = await waitWithAbort(CHUNK_PACING_MS, input.signal);
          if (!paced) return null;
        }
      }

      const frame = settled
        ? (completedFrame as ExtractedClientSuggestionFrame | null)
        : await framePromise;
      return frame?.kind === "ok" ? frame.output : null;
    } finally {
      input.signal.removeEventListener("abort", onAbort);
    }
  } finally {
    if (shellFallbackTimer !== null) clearTimeout(shellFallbackTimer);
    if (timeoutTimer !== null) clearTimeout(timeoutTimer);
    unsubscribe?.();
    unsubscribe = null;
    closeTerminalNow();
  }
}

export async function generateClientPromptSuggestions(
  input: GenerateClientPromptSuggestionsInput,
): Promise<ClientPromptSuggestionOutcome> {
  if (input.signal.aborted) return { status: "failed", reason: "aborted" };

  const candidates = pickClientPromptSuggestionCliCandidates(input.serverConfig, {
    projectId: input.projectId,
  });
  if (candidates.length === 0) return { status: "failed", reason: "no-cli-provider" };

  const customRunner = input.runner;
  let defaultRunner: ClientPromptSuggestionRunner | null = null;
  if (!customRunner) {
    const runtime = input.runtime;
    if (!runtime || !runtime.canOperateTerminal(input.environmentId)) {
      return { status: "failed", reason: "terminal-permission-denied" };
    }
    const os: ClientPromptSuggestionOs = input.serverConfig.environment.platform.os;
    if (os !== "darwin" && os !== "linux" && os !== "windows") {
      return { status: "failed", reason: "error" };
    }
    const cwd = resolveSystemMonitorCwd({
      cwd: input.serverConfig.cwd,
      scratchWorkspaceRoot: input.serverConfig.scratchWorkspaceRoot,
      workspaceRoots: runtime.readWorkspaceRoots(input.environmentId),
    });
    if (!cwd) return { status: "failed", reason: "error" };
    defaultRunner = ({ candidate, prompt, signal, timeoutMs }) =>
      runTerminalOneShotSuggestion({
        registry: runtime.registry,
        terminalAtoms: runtime.terminalAtoms,
        environmentId: input.environmentId,
        cwd,
        os,
        candidate,
        prompt,
        signal,
        timeoutMs,
      });
  }

  const runCandidate = customRunner ?? defaultRunner;
  if (!runCandidate) return { status: "failed", reason: "error" };

  const prompt = buildClientPromptSuggestionPrompt({
    userText: input.latestUserText,
    assistantText: input.latestAssistantText,
    language: input.language,
  });
  const totalBudgetMs = input.timeoutMs ?? CLIENT_PROMPT_SUGGESTION_TIMEOUT_MS;
  const deadline = Date.now() + totalBudgetMs;
  let sawTimeout = false;

  for (const candidate of candidates) {
    if (input.signal.aborted) return { status: "failed", reason: "aborted" };
    const remainingMs = deadline - Date.now();
    if (remainingMs < 1_500) {
      sawTimeout = true;
      break;
    }
    const attemptTimeoutMs = Math.min(remainingMs, CLIENT_PROMPT_SUGGESTION_ATTEMPT_TIMEOUT_MS);
    const attemptController = new AbortController();
    let attemptTimedOut = false;
    const onParentAbort = () => attemptController.abort();
    input.signal.addEventListener("abort", onParentAbort, { once: true });
    const attemptTimer = setTimeout(() => {
      attemptTimedOut = true;
      attemptController.abort();
    }, attemptTimeoutMs);
    try {
      const rawOutput = await runCandidate({
        candidate,
        prompt,
        signal: attemptController.signal,
        timeoutMs: attemptTimeoutMs,
      });
      if (input.signal.aborted) return { status: "failed", reason: "aborted" };
      if (attemptTimedOut) {
        sawTimeout = true;
        continue;
      }
      if (!rawOutput) continue;
      const parsed = parseClientPromptSuggestionsResult(rawOutput, {
        runId: input.runId,
        cliDriver: candidate.driver,
        latestUserText: input.latestUserText,
      });
      if (parsed.status === "ready") {
        return parsed;
      }
      // Valid empty `[]` reply from a healthy model means no follow-up is appropriate; do not retry.
      if (parsed.status === "empty") {
        return { status: "empty" };
      }
    } catch {
      if (input.signal.aborted) return { status: "failed", reason: "aborted" };
      if (attemptTimedOut) sawTimeout = true;
    } finally {
      clearTimeout(attemptTimer);
      input.signal.removeEventListener("abort", onParentAbort);
    }
  }

  return { status: "failed", reason: sawTimeout ? "timeout" : "error" };
}

export interface ClientPromptSuggestionCoordinator {
  readonly cache: ClientPromptSuggestionCache;
  readonly isCoolingDown: (key: string) => boolean;
  readonly clearCooldowns: () => void;
  readonly request: (
    key: string,
    execute: (signal: AbortSignal) => Promise<ClientPromptSuggestionOutcome>,
  ) => Promise<ClientPromptSuggestionOutcome>;
  readonly cancelKey: (key: string) => void;
  readonly cancelAll: () => void;
}

/**
 * Ensures at most one client-side LLM suggestion request runs globally at any moment, coalesces
 * duplicate requests for the same key, permanently caches genuine model hits/empty answers in an
 * LRU, and applies only a short retry cooldown to transient failures or permission denials.
 */
export function createClientPromptSuggestionCoordinator(
  cache: ClientPromptSuggestionCache = createClientPromptSuggestionCache(),
  options?: {
    readonly retryCooldownMs?: number;
    readonly now?: () => number;
  },
): ClientPromptSuggestionCoordinator {
  const retryCooldownMs = options?.retryCooldownMs ?? CLIENT_PROMPT_SUGGESTION_RETRY_COOLDOWN_MS;
  const now = options?.now ?? Date.now;
  const cooldowns = new Map<
    string,
    {
      readonly reason: Exclude<ClientPromptSuggestionFailureReason, "aborted">;
      readonly expiresAt: number;
    }
  >();
  let active: {
    readonly key: string;
    readonly controller: AbortController;
    readonly promise: Promise<ClientPromptSuggestionOutcome>;
  } | null = null;

  const readActiveCooldown = (key: string) => {
    const entry = cooldowns.get(key);
    if (entry === undefined) return undefined;
    if (now() >= entry.expiresAt) {
      cooldowns.delete(key);
      return undefined;
    }
    return entry;
  };

  const setCooldown = (
    key: string,
    reason: Exclude<ClientPromptSuggestionFailureReason, "aborted">,
  ) => {
    cooldowns.delete(key);
    cooldowns.set(key, { reason, expiresAt: now() + retryCooldownMs });
    while (cooldowns.size > CLIENT_PROMPT_SUGGESTION_CACHE_LIMIT) {
      const oldest = cooldowns.keys().next().value;
      if (oldest === undefined) break;
      cooldowns.delete(oldest);
    }
  };

  return {
    cache,
    isCoolingDown: (key) => readActiveCooldown(key) !== undefined,
    clearCooldowns: () => {
      cooldowns.clear();
    },
    request: (key, execute) => {
      const cached = cache.get(key);
      if (cached !== undefined) {
        return Promise.resolve(cached);
      }
      const cooling = readActiveCooldown(key);
      if (cooling !== undefined) {
        return Promise.resolve({ status: "failed", reason: cooling.reason });
      }
      if (active !== null && active.key === key && !active.controller.signal.aborted) {
        return active.promise;
      }
      if (active !== null) {
        active.controller.abort();
        active = null;
      }
      const controller = new AbortController();
      const promise = execute(controller.signal)
        .then((outcome): ClientPromptSuggestionOutcome => {
          if (outcome.status === "ready" || outcome.status === "empty") {
            if (controller.signal.aborted) {
              return { status: "failed", reason: "aborted" };
            }
            cooldowns.delete(key);
            cache.set(key, outcome);
            return outcome;
          }
          if (controller.signal.aborted || outcome.reason === "aborted") {
            return { status: "failed", reason: "aborted" };
          }
          setCooldown(key, outcome.reason);
          return outcome;
        })
        .catch((): ClientPromptSuggestionOutcome => {
          if (controller.signal.aborted) {
            return { status: "failed", reason: "aborted" };
          }
          setCooldown(key, "error");
          return { status: "failed", reason: "error" };
        })
        .finally(() => {
          if (active?.controller === controller) {
            active = null;
          }
        });
      active = { key, controller, promise };
      return promise;
    },
    cancelKey: (key) => {
      if (active?.key === key) {
        active.controller.abort();
        active = null;
      }
    },
    cancelAll: () => {
      active?.controller.abort();
      active = null;
    },
  };
}

const sharedCoordinator = createClientPromptSuggestionCoordinator();

export function startClientPromptSuggestionAttempt(input: {
  readonly coordinator: ClientPromptSuggestionCoordinator;
  readonly cacheKey: string;
  readonly graceMs: number;
  readonly draftKey: string | null;
  readonly runtime: Pick<ClientPromptSuggestionRuntime, "hasDraftText" | "subscribeDraftHasText">;
  readonly execute: (signal: AbortSignal) => Promise<ClientPromptSuggestionOutcome>;
  readonly onResolved: (suggestions: readonly MobilePromptSuggestion[]) => void;
}): () => void {
  let cancelled = false;
  let started = false;
  let unsubscribeDraft: (() => void) | null = null;

  const trigger = () => {
    if (cancelled || started) return;
    if (input.draftKey !== null && input.runtime.hasDraftText(input.draftKey)) {
      if (unsubscribeDraft === null && input.runtime.subscribeDraftHasText !== undefined) {
        const draftKey = input.draftKey;
        unsubscribeDraft = input.runtime.subscribeDraftHasText(draftKey, () => {
          if (cancelled || started) return;
          if (!input.runtime.hasDraftText(draftKey)) {
            unsubscribeDraft?.();
            unsubscribeDraft = null;
            trigger();
          }
        });
      }
      return;
    }
    started = true;
    unsubscribeDraft?.();
    unsubscribeDraft = null;
    void input.coordinator.request(input.cacheKey, input.execute).then((outcome) => {
      if (cancelled) return;
      input.onResolved(
        outcome.status === "ready" ? outcome.suggestions : EMPTY_MOBILE_PROMPT_SUGGESTIONS,
      );
    });
  };

  const graceTimer = setTimeout(trigger, input.graceMs);

  return () => {
    cancelled = true;
    clearTimeout(graceTimer);
    unsubscribeDraft?.();
    unsubscribeDraft = null;
    input.coordinator.cancelKey(input.cacheKey);
  };
}

export interface UseMobilePromptSuggestionsInput {
  readonly enabled: boolean;
  readonly clientFallbackEnabled: boolean;
  readonly expectServerPrediction?: boolean;
  readonly connected: boolean;
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId | null;
  readonly projectId: ProjectId | null;
  readonly isDelegatedThread: boolean;
  readonly latestRun: {
    readonly runId: RunId;
    readonly status: OrchestrationV2Run["status"];
  } | null;
  readonly hasServerPrediction: boolean;
  readonly hasServerConfig: boolean;
  readonly providerFingerprint: string;
  readonly promptSuggestionModelSelection: ModelSelection | null;
  readonly latestUserText: string | null;
  readonly latestUserIsAutomated: boolean;
  readonly latestAssistantText: string | null;
  readonly languagePreference: MobilePromptSuggestionLanguage;
  readonly appLocale: string;
  readonly composerDraftKey: string | null;
  readonly runtime: ClientPromptSuggestionRuntime;
}

export function useMobilePromptSuggestions(
  input: UseMobilePromptSuggestionsInput,
): readonly MobilePromptSuggestion[] {
  const [resolved, setResolved] = useState<{
    readonly key: string;
    readonly suggestions: readonly MobilePromptSuggestion[];
  } | null>(null);
  const [terminalPermissionState, setTerminalPermissionState] = useState<{
    readonly environmentId: EnvironmentId;
    readonly allowed: boolean;
  } | null>(null);
  const [draftHasTextState, setDraftHasTextState] = useState<{
    readonly draftKey: string;
    readonly hasText: boolean;
  } | null>(null);

  const canOperateTerminal =
    input.environmentId === null
      ? false
      : terminalPermissionState?.environmentId === input.environmentId
        ? terminalPermissionState.allowed
        : input.runtime.canOperateTerminal(input.environmentId);

  const hasDraftText =
    input.composerDraftKey === null
      ? false
      : draftHasTextState?.draftKey === input.composerDraftKey
        ? draftHasTextState.hasText
        : input.runtime.hasDraftText(input.composerDraftKey);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to external session scope store so gaining terminal permission invalidates the suggestion cache immediately
  useEffect(() => {
    const environmentId = input.environmentId;
    const subscribe = input.runtime.subscribeCanOperateTerminal;
    if (environmentId === null || subscribe === undefined) return;
    return subscribe(environmentId, () => {
      const allowed = input.runtime.canOperateTerminal(environmentId);
      setTerminalPermissionState((previous) =>
        previous?.environmentId === environmentId && previous.allowed === allowed
          ? previous
          : { environmentId, allowed },
      );
    });
  }, [input.environmentId, input.runtime]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to external draft text emptiness so clearing a draft after the grace window re-triggers suggestion generation
  useEffect(() => {
    const draftKey = input.composerDraftKey;
    const subscribe = input.runtime.subscribeDraftHasText;
    if (draftKey === null || subscribe === undefined) return;
    return subscribe(draftKey, () => {
      const hasText = input.runtime.hasDraftText(draftKey);
      setDraftHasTextState((previous) =>
        previous?.draftKey === draftKey && previous.hasText === hasText
          ? previous
          : { draftKey, hasText },
      );
    });
  }, [input.composerDraftKey, input.runtime]);

  const latestRunId = input.latestRun?.runId ?? null;
  const latestRunStatus = input.latestRun?.status ?? null;
  const resolvedLanguage = resolveSuggestionLanguage(
    input.languagePreference,
    [input.latestUserText, input.latestAssistantText],
    input.appLocale,
  );
  const cacheKey =
    input.environmentId !== null && input.threadId !== null && latestRunId !== null
      ? clientPromptSuggestionCacheKey({
          environmentId: input.environmentId,
          threadId: input.threadId,
          runId: latestRunId,
          language: resolvedLanguage,
          canOperateTerminal,
          providerFingerprint: input.providerFingerprint,
          promptSuggestionModelSelection: input.promptSuggestionModelSelection,
        })
      : null;

  const cachedEntry = cacheKey !== null ? sharedCoordinator.cache.peek(cacheKey) : undefined;
  const hasCachedEntry = cachedEntry !== undefined;
  const gatePassed =
    input.enabled &&
    input.clientFallbackEnabled &&
    input.connected &&
    !input.hasServerPrediction &&
    input.hasServerConfig &&
    canOperateTerminal &&
    input.providerFingerprint !== "none" &&
    input.environmentId !== null &&
    input.threadId !== null &&
    latestRunId !== null &&
    shouldGenerateClientPromptSuggestion({
      runStatus: latestRunStatus,
      isDelegatedThread: input.isDelegatedThread,
      hasDraftText,
      latestUserText: input.latestUserText,
      latestAssistantText: input.latestAssistantText,
      latestUserIsAutomated: input.latestUserIsAutomated,
    });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits for server grace window then runs one bounded client-side LLM request if no server prediction arrived
  useEffect(() => {
    if (
      !gatePassed ||
      cacheKey === null ||
      hasCachedEntry ||
      input.environmentId === null ||
      input.threadId === null ||
      latestRunId === null ||
      !input.latestUserText ||
      !input.latestAssistantText
    ) {
      return;
    }

    const environmentId = input.environmentId;
    const threadId = input.threadId;
    const projectId = input.projectId;
    const runId = latestRunId;
    const latestUserText = input.latestUserText;
    const latestAssistantText = input.latestAssistantText;
    const runtime = input.runtime;
    const graceMs =
      input.expectServerPrediction === false
        ? CLIENT_PROMPT_SUGGESTION_NO_SERVER_GRACE_MS
        : CLIENT_PROMPT_SUGGESTION_GRACE_MS;

    return startClientPromptSuggestionAttempt({
      coordinator: sharedCoordinator,
      cacheKey,
      graceMs,
      draftKey: input.composerDraftKey,
      runtime,
      execute: (signal) => {
        const serverConfig = runtime.readServerConfig(environmentId);
        if (!serverConfig) {
          return Promise.resolve({ status: "failed", reason: "error" });
        }
        return generateClientPromptSuggestions({
          environmentId,
          threadId,
          projectId,
          runId,
          serverConfig,
          latestUserText,
          latestAssistantText,
          language: resolvedLanguage,
          signal,
          runtime,
        });
      },
      onResolved: (suggestions) => {
        setResolved({ key: cacheKey, suggestions });
      },
    });
  }, [
    cacheKey,
    gatePassed,
    hasCachedEntry,
    input.composerDraftKey,
    input.environmentId,
    input.expectServerPrediction,
    input.latestAssistantText,
    input.latestUserText,
    input.projectId,
    input.runtime,
    input.threadId,
    latestRunId,
    resolvedLanguage,
  ]);

  if (
    !input.enabled ||
    !input.clientFallbackEnabled ||
    input.hasServerPrediction ||
    cacheKey === null
  ) {
    return EMPTY_MOBILE_PROMPT_SUGGESTIONS;
  }
  if (cachedEntry !== undefined) {
    return cachedEntry.status === "ready"
      ? cachedEntry.suggestions
      : EMPTY_MOBILE_PROMPT_SUGGESTIONS;
  }
  return resolved?.key === cacheKey ? resolved.suggestions : EMPTY_MOBILE_PROMPT_SUGGESTIONS;
}
