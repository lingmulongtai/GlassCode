import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  getEnvironmentSpeechStatus,
  getEnvironmentSpeechStreamUrl,
  transcribeCloudPcm,
  transcribeEnvironmentPcm,
} from "@t3tools/client-runtime/voice-input";
import { MessageId, ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import {
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  type CloudSpeechModelId,
  type CloudSpeechProvider,
  type SpeechStreamEvent,
  type SpeechTranscriptionOptions,
} from "@t3tools/contracts/speech";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { uuidv4 } from "../../lib/uuid";
import type { Preferences } from "../../persistence/mobile-preferences";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { environmentPresentations } from "../../state/presentation";
import { environmentSession } from "../../state/session";
import { environmentShell } from "../../state/shell";
import { threadEnvironment } from "../../state/threads";
import { resolveBotEnvironmentId } from "../threebot/threebotModel";
import { getThreebotStoreState } from "../threebot/threebotStore";
import {
  cloudVoiceConnectionAtom,
  runSpeech,
  voiceConnectionAtom,
  voiceGrantAtom,
} from "../voice-input/voiceDestination";
import {
  concatBytes,
  decodeBase64ToBytes,
  decodeImaAdpcmPacket,
  pcm16BytesToFloat32Bytes,
  splitLiveCaptionPrefix,
} from "./imaAdpcm";
import { sendTamaBleLine } from "./tamaBleNative";
import {
  buildTamaVoicePayload,
  isTamaVisibleMainThread,
  isThreadRunningForTama,
} from "./tamaBleProtocol";
import { resolveTamaVoiceModelSelection } from "./tamaModelRouting";

interface ResolvedSpeechRoute {
  readonly environmentId: EnvironmentId;
  readonly prepared: NonNullable<ReturnType<typeof getPreparedForEnv>>;
  readonly cloud?: {
    readonly provider: CloudSpeechProvider;
    readonly model?: CloudSpeechModelId;
  };
}

interface ResolvedTargetThread {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly wireTarget: string;
  readonly running: boolean;
  readonly runtimeMode: "approval-required" | "auto-accept-edits" | "auto" | "full-access";
}

interface ActiveVoiceSession {
  readonly voiceId: number;
  readonly bleSessionId: number;
  readonly targetThreadHint: string;
  readonly abort: AbortController;
  readonly pcmChunks: Uint8Array[];
  totalPcmBytes: number;
  lastPreviewBytes: number;
  lastLivePushMs: number;
  lastFullPreview: string;
  committed: string;
  partial: string;
  finalText: string;
  toTitle: string;
  toRunning: boolean;
  targetEnvId: EnvironmentId | null;
  targetThreadId: ThreadId | null;
  targetRuntimeMode: ResolvedTargetThread["runtimeMode"];
  ws: WebSocket | null;
  wsReady: boolean;
  wsPcm16: boolean;
  wsPendingChunks: Uint8Array[];
  wsFinishedResolve: ((text: string) => void) | null;
  wsFinishedReject: ((err: Error) => void) | null;
  previewTimer: ReturnType<typeof setInterval> | null;
  previewInFlight: boolean;
  ended: boolean;
  aborted: boolean;
}

const LIVE_PUSH_MIN_INTERVAL_MS = 110;
const FALLBACK_PREVIEW_INTERVAL_MS = 1100;
const FALLBACK_MIN_NEW_BYTES = 16_000 * 2 * 0.65; // ~0.65 s of 16 kHz mono PCM16

let nextVoiceId = 1;
let activeSession: ActiveVoiceSession | null = null;
let lastCompletedSession: {
  readonly voiceId: number;
  readonly text: string;
  readonly targetThreadHint: string;
  readonly targetEnvId: EnvironmentId | null;
  readonly targetThreadId: ThreadId | null;
  readonly targetRuntimeMode: ResolvedTargetThread["runtimeMode"];
} | null = null;

function getPreparedForEnv(environmentId: EnvironmentId) {
  return Option.getOrNull(
    appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
  );
}

function readSpeechOptions(): SpeechTranscriptionOptions {
  const prefResult = appAtomRegistry.get(mobilePreferencesAtom);
  const prefs = AsyncResult.getOrElse(prefResult, (): Preferences => ({}));
  return {
    speechLanguage: prefs.speechLanguage ?? DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS.speechLanguage,
    speechSilenceFiltering:
      prefs.speechSilenceFiltering ?? DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS.speechSilenceFiltering,
    speechRemoveFillerWords:
      prefs.speechRemoveFillerWords ?? DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS.speechRemoveFillerWords,
    speechCustomWords:
      prefs.speechCustomWords ?? DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS.speechCustomWords,
    speechTranslateToEnglish: false,
  };
}

function resolveSpeechRoute(preferredEnvId: EnvironmentId | null): ResolvedSpeechRoute | null {
  const grant = appAtomRegistry.get(voiceGrantAtom);
  if (grant) {
    if (grant.destination.kind === "cloud") {
      const conn = appAtomRegistry.get(cloudVoiceConnectionAtom(grant.destination.environmentId));
      if (conn) {
        return {
          environmentId: grant.destination.environmentId,
          prepared: conn,
          cloud: {
            provider: grant.destination.provider,
            ...(grant.destination.provider === "openrouter"
              ? { model: grant.destination.model }
              : {}),
          },
        };
      }
    } else {
      const conn = appAtomRegistry.get(voiceConnectionAtom(grant.destination.environmentId));
      if (conn) {
        return {
          environmentId: grant.destination.environmentId,
          prepared: conn,
        };
      }
    }
  }

  // Fallback: pick preferred scoped environment or any connected environment with voiceTranscription.
  const all = appAtomRegistry.get(environmentPresentations.presentationsWithProvidersAtom);
  const candidates: EnvironmentId[] = [];
  if (preferredEnvId && all.has(preferredEnvId)) candidates.push(preferredEnvId);
  for (const envId of all.keys()) {
    if (!candidates.includes(envId)) candidates.push(envId);
  }
  for (const envId of candidates) {
    const conn = appAtomRegistry.get(voiceConnectionAtom(envId));
    if (conn) return { environmentId: envId, prepared: conn };
  }
  for (const envId of candidates) {
    const prepared = getPreparedForEnv(envId);
    const pres = all.get(envId);
    if (prepared && pres?.connection.phase === "connected") {
      return { environmentId: envId, prepared };
    }
  }
  return null;
}

export interface TamaVoiceBotOption {
  readonly slug: string;
  readonly name: string;
  readonly mainThreadId: string | null;
  readonly primary: boolean;
  readonly environmentId?: string;
  readonly activeEnvironmentId?: string;
}

function readThreebotContext(): {
  readonly bots: ReadonlyArray<TamaVoiceBotOption>;
  readonly primaryBotSlug: string | null;
  readonly gatewayEnvironmentId: EnvironmentId | null;
  readonly hiddenThreadIds: Set<string>;
} {
  const prefResult = appAtomRegistry.get(mobilePreferencesAtom);
  const prefs = AsyncResult.getOrElse(prefResult, (): Preferences => ({}));
  const gw = prefs.threebotGateway ?? null;
  const liveBots = getThreebotStoreState().bots;
  const sourceBots: ReadonlyArray<{
    readonly slug: string;
    readonly name: string;
    readonly label?: string;
    readonly mainThreadId?: string | null;
    readonly primary?: boolean;
    readonly hidden?: boolean;
    readonly environmentId?: string;
    readonly activeEnvironmentId?: string;
  }> = liveBots.length > 0 ? liveBots : (gw?.cachedBots ?? []);

  const hiddenThreadIds = new Set<string>();
  const bots: TamaVoiceBotOption[] = [];
  for (const bot of sourceBots) {
    if (bot.mainThreadId) hiddenThreadIds.add(bot.mainThreadId);
    if (bot.hidden) continue;
    bots.push({
      slug: bot.slug,
      name: bot.name || bot.label || bot.slug,
      mainThreadId: bot.mainThreadId ?? null,
      primary: bot.primary === true,
      environmentId: bot.environmentId,
      activeEnvironmentId: bot.activeEnvironmentId,
    });
  }

  const primaryBotSlug = gw?.primaryBotSlug ?? null;
  const gatewayEnvironmentId =
    gw?.environmentId && gw.environmentId.trim().length > 0
      ? (gw.environmentId as EnvironmentId)
      : null;

  return { bots, primaryBotSlug, gatewayEnvironmentId, hiddenThreadIds };
}

export function getTamaThreebotVoiceInfo(): {
  readonly bots: ReadonlyArray<TamaVoiceBotOption>;
  readonly primaryBot: TamaVoiceBotOption | null;
  readonly hiddenThreadIds: ReadonlySet<string>;
} {
  const ctx = readThreebotContext();
  const primaryBot =
    (ctx.primaryBotSlug ? ctx.bots.find((b) => b.slug === ctx.primaryBotSlug) : undefined) ??
    ctx.bots.find((b) => b.primary) ??
    ctx.bots[0] ??
    null;
  return {
    bots: ctx.bots,
    primaryBot,
    hiddenThreadIds: ctx.hiddenThreadIds,
  };
}

function resolveThreebotTarget(
  targetHint: string,
  allEnvIds: ReadonlyArray<EnvironmentId>,
  allThreads: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly thread: OrchestrationV2ThreadShell;
  }>,
): ResolvedTargetThread | null {
  const ctx = readThreebotContext();
  if (ctx.bots.length === 0) return null;

  let chosen: TamaVoiceBotOption | null = null;
  if (targetHint.startsWith("bot:")) {
    const slug = targetHint.slice(4).trim();
    chosen = ctx.bots.find((b) => b.slug === slug) ?? null;
  }
  if (!chosen) {
    chosen =
      (ctx.primaryBotSlug ? ctx.bots.find((b) => b.slug === ctx.primaryBotSlug) : undefined) ??
      ctx.bots.find((b) => b.primary) ??
      ctx.bots[0] ??
      null;
  }
  if (!chosen?.mainThreadId) return null;

  const matched = allThreads.find((entry) => entry.thread.id === chosen!.mainThreadId);
  if (matched) {
    return {
      environmentId: matched.environmentId,
      threadId: matched.thread.id,
      wireTarget: `Bot: ${chosen.name}`,
      running: isThreadRunningForTama(matched.thread),
      runtimeMode: matched.thread.runtimeMode ?? "full-access",
    };
  }

  const resolvedEnvId = resolveBotEnvironmentId(
    chosen,
    ctx.gatewayEnvironmentId,
    allEnvIds.map((environmentId) => ({ environmentId })),
  );
  if (!resolvedEnvId) return null;
  return {
    environmentId: resolvedEnvId,
    threadId: ThreadId.make(chosen.mainThreadId),
    wireTarget: `Bot: ${chosen.name}`,
    running: false,
    runtimeMode: "full-access",
  };
}

export function resolveTamaTargetDisplayName(
  targetHint: string,
  recentThreads?: ReadonlyArray<{ readonly id: string; readonly t: string }>,
): string {
  const hint = (targetHint || "bot").trim();
  const { bots, primaryBot } = getTamaThreebotVoiceInfo();
  const botWire = (name: string) => `${["Bot", name].join(": ")}`;
  const fallbackLatest = "latest";
  if (hint === "bot") {
    return primaryBot ? botWire(primaryBot.name) : fallbackLatest;
  }
  if (hint.startsWith("bot:")) {
    const slug = hint.slice(4).trim();
    const match = bots.find((b) => b.slug === slug);
    return match ? botWire(match.name) : primaryBot ? botWire(primaryBot.name) : fallbackLatest;
  }
  if (hint === "latest") return fallbackLatest;
  if (hint === "new") return "new";
  const matchThread = recentThreads?.find((t) => t.id === hint);
  if (matchThread?.t) return matchThread.t;
  return "chat";
}

function resolveTargetThread(
  targetHint: string,
  scopedEnvId: EnvironmentId | null,
): ResolvedTargetThread | null {
  const all = appAtomRegistry.get(environmentPresentations.presentationsAtom);
  const envIds: EnvironmentId[] = [];
  if (scopedEnvId && all.has(scopedEnvId)) {
    envIds.push(scopedEnvId);
  } else {
    for (const [envId, pres] of all) {
      if (pres.connection.phase === "connected") envIds.push(envId);
    }
  }

  const allThreads: Array<{
    readonly environmentId: EnvironmentId;
    readonly thread: OrchestrationV2ThreadShell;
  }> = [];

  for (const envId of envIds) {
    const snap = Option.getOrNull(readShellSnapshot(envId));
    if (!snap) continue;
    for (const thread of snap.threads) {
      if (!thread.archivedAt && !thread.deletedAt) {
        allThreads.push({ environmentId: envId, thread });
      }
    }
  }

  const effectiveHint = (targetHint || "bot").trim();

  if (effectiveHint === "bot" || effectiveHint.startsWith("bot:")) {
    const allConnectedEnvIds: EnvironmentId[] = [];
    for (const [envId, pres] of all) {
      if (pres.connection.phase === "connected") allConnectedEnvIds.push(envId);
    }
    const botTarget = resolveThreebotTarget(effectiveHint, allConnectedEnvIds, allThreads);
    if (botTarget) return botTarget;
    // Fallback to latest visible main thread when no Threebot bot is configured.
  }

  if (effectiveHint === "new") {
    const envId = envIds[0];
    if (!envId) return null;
    return {
      environmentId: envId,
      threadId: null,
      wireTarget: "new",
      running: false,
      runtimeMode: "full-access",
    };
  }

  if (
    effectiveHint &&
    effectiveHint !== "latest" &&
    effectiveHint !== "bot" &&
    !effectiveHint.startsWith("bot:")
  ) {
    const exact = allThreads.find((entry) => entry.thread.id === effectiveHint);
    if (exact) {
      return {
        environmentId: exact.environmentId,
        threadId: exact.thread.id,
        wireTarget: exact.thread.title || "chat",
        running: isThreadRunningForTama(exact.thread),
        runtimeMode: exact.thread.runtimeMode ?? "full-access",
      };
    }
  }

  // Default / fallback "latest": pick most recently active primary (non-subagent) thread.
  const { hiddenThreadIds } = getTamaThreebotVoiceInfo();
  const mainThreads = allThreads.filter(({ thread }) =>
    isTamaVisibleMainThread(thread, hiddenThreadIds),
  );
  const candidates = mainThreads.length > 0 ? mainThreads : allThreads;
  const sorted = [...candidates].sort((a, b) => {
    const aMs = Date.parse(String(a.thread.latestUserMessageAt ?? a.thread.updatedAt ?? "")) || 0;
    const bMs = Date.parse(String(b.thread.latestUserMessageAt ?? b.thread.updatedAt ?? "")) || 0;
    return bMs - aMs;
  });
  const first = sorted[0];
  if (!first) {
    const fallbackEnv = envIds[0];
    if (!fallbackEnv) return null;
    return {
      environmentId: fallbackEnv,
      threadId: null,
      wireTarget: "new",
      running: false,
      runtimeMode: "full-access",
    };
  }
  return {
    environmentId: first.environmentId,
    threadId: first.thread.id,
    wireTarget: first.thread.title || "latest",
    running: isThreadRunningForTama(first.thread),
    runtimeMode: first.thread.runtimeMode ?? "full-access",
  };
}

function readShellSnapshot(envId: EnvironmentId) {
  return appAtomRegistry.get(environmentShell.stateValueAtom(envId)).snapshot;
}

async function pushVoiceState(params: Parameters<typeof buildTamaVoicePayload>[0]): Promise<void> {
  await sendTamaBleLine(JSON.stringify(buildTamaVoicePayload(params)));
}

function cleanupSession(session: ActiveVoiceSession): void {
  if (session.previewTimer !== null) {
    clearInterval(session.previewTimer);
    session.previewTimer = null;
  }
  session.abort.abort();
  if (session.ws) {
    try {
      session.ws.close();
    } catch {
      // Ignore close errors.
    }
    session.ws = null;
  }
}

function pushLiveCaptionThrottled(session: ActiveVoiceSession, force = false): void {
  if (session.aborted) return;
  const now = Date.now();
  if (!force && now - session.lastLivePushMs < LIVE_PUSH_MIN_INTERVAL_MS) return;
  if (!session.committed && !session.partial) return;
  session.lastLivePushMs = now;
  void pushVoiceState({
    id: session.voiceId,
    st: "live",
    committed: session.committed,
    partial: session.partial,
    to: session.toTitle,
    run: session.toRunning,
  });
}

function sendWsAudioChunk(session: ActiveVoiceSession, pcm16: Uint8Array): void {
  const ws = session.ws;
  if (!ws || ws.readyState !== WebSocket.OPEN || !session.wsReady) {
    session.wsPendingChunks.push(pcm16);
    return;
  }
  const payload = session.wsPcm16 ? pcm16 : pcm16BytesToFloat32Bytes(pcm16);
  const buffer = new ArrayBuffer(payload.byteLength);
  new Uint8Array(buffer).set(payload);
  try {
    ws.send(buffer);
  } catch {
    // Fallback buffer still retains full PCM if WS drops.
  }
}

async function startStreamingWebSocket(
  session: ActiveVoiceSession,
  route: ResolvedSpeechRoute,
  options: SpeechTranscriptionOptions,
): Promise<boolean> {
  if (route.cloud) return false;
  try {
    const status = await runSpeech(
      getEnvironmentSpeechStatus(route.prepared),
      session.abort.signal,
    );
    if (!status.supported || status.state === "missing-model" || !status.supportsStreaming) {
      return false;
    }
    const wsUrl = await runSpeech(
      getEnvironmentSpeechStreamUrl(route.prepared),
      session.abort.signal,
    );
    if (session.aborted) return false;

    const ws = new WebSocket(wsUrl);
    ws.binaryType = "arraybuffer";
    session.ws = ws;
    session.wsPcm16 = status.supportsStreamPcm16 === true;

    ws.onopen = () => {
      if (session.aborted || session.ws !== ws) {
        ws.close();
        return;
      }
      ws.send(
        JSON.stringify({
          type: "start",
          options,
          audioEncoding: session.wsPcm16 ? "pcm16" : "float32",
          partialText: true,
        }),
      );
    };

    ws.onmessage = (event) => {
      if (session.aborted || typeof event.data !== "string") return;
      let parsed: SpeechStreamEvent | null = null;
      try {
        parsed = JSON.parse(event.data) as SpeechStreamEvent;
      } catch {
        return;
      }
      if (!parsed) return;
      if (parsed.type === "ready") {
        session.wsReady = true;
        const queued = session.wsPendingChunks.splice(0);
        for (const chunk of queued) {
          sendWsAudioChunk(session, chunk);
        }
        if (session.ended) {
          try {
            ws.send(JSON.stringify({ type: "finish" }));
          } catch {
            // Ignore.
          }
        }
      } else if (parsed.type === "update" && parsed.text) {
        session.committed = parsed.text.committed.trim();
        session.partial = parsed.text.tentative.trim();
        pushLiveCaptionThrottled(session);
      } else if (parsed.type === "finished") {
        session.wsFinishedResolve?.(parsed.text.trim());
        session.wsFinishedResolve = null;
        session.wsFinishedReject = null;
      } else if (parsed.type === "error") {
        session.wsFinishedReject?.(new Error(parsed.message || "Speech stream error"));
        session.wsFinishedResolve = null;
        session.wsFinishedReject = null;
      }
    };

    ws.onerror = () => {
      session.wsFinishedReject?.(new Error("Voice stream connection error"));
      session.wsFinishedResolve = null;
      session.wsFinishedReject = null;
    };

    ws.onclose = () => {
      if (session.ws === ws) {
        session.ws = null;
        session.wsReady = false;
      }
      if (session.wsFinishedReject) {
        session.wsFinishedReject(new Error("Voice stream closed early"));
        session.wsFinishedResolve = null;
        session.wsFinishedReject = null;
      }
    };
    return true;
  } catch {
    return false;
  }
}

async function transcribeBufferedPcm(
  route: ResolvedSpeechRoute,
  pcmBytes: Uint8Array,
  options: SpeechTranscriptionOptions,
  signal: AbortSignal,
): Promise<string> {
  const canSend = () => !signal.aborted;
  const upload = { s16le: pcmBytes } as const;
  const result = await runSpeech(
    route.cloud
      ? transcribeCloudPcm(
          route.prepared,
          route.cloud.provider,
          upload,
          options,
          canSend,
          route.cloud.model,
        )
      : transcribeEnvironmentPcm(route.prepared, upload, options, canSend),
    signal,
    canSend,
  );
  return result.text.trim();
}

function startFallbackPreviewLoop(
  session: ActiveVoiceSession,
  route: ResolvedSpeechRoute,
  options: SpeechTranscriptionOptions,
): void {
  session.previewTimer = setInterval(() => {
    if (session.aborted || session.ended || session.previewInFlight) return;
    if (session.totalPcmBytes - session.lastPreviewBytes < FALLBACK_MIN_NEW_BYTES) return;
    session.previewInFlight = true;
    const snapshotBytes = concatBytes(session.pcmChunks);
    session.lastPreviewBytes = snapshotBytes.byteLength;
    void transcribeBufferedPcm(route, snapshotBytes, options, session.abort.signal)
      .then((text) => {
        if (session.aborted || session.ended || !text) return;
        const split = splitLiveCaptionPrefix(session.lastFullPreview, text);
        session.lastFullPreview = text;
        session.committed = split.committed;
        session.partial = split.partial;
        pushLiveCaptionThrottled(session, true);
      })
      .catch(() => {
        // Ignore transient preview errors; final upload runs on @@VEND.
      })
      .finally(() => {
        session.previewInFlight = false;
      });
  }, FALLBACK_PREVIEW_INTERVAL_MS);
}

export async function handleTamaVoiceStart(params: {
  readonly sessionId: number;
  readonly targetThreadHint: string;
  readonly scopedEnvironmentId: EnvironmentId | null;
}): Promise<void> {
  if (activeSession) {
    activeSession.aborted = true;
    cleanupSession(activeSession);
    activeSession = null;
  }

  const voiceId = nextVoiceId++;
  const target = resolveTargetThread(params.targetThreadHint, params.scopedEnvironmentId);
  const route = resolveSpeechRoute(target?.environmentId ?? params.scopedEnvironmentId);

  const session: ActiveVoiceSession = {
    voiceId,
    bleSessionId: params.sessionId,
    targetThreadHint: params.targetThreadHint,
    abort: new AbortController(),
    pcmChunks: [],
    totalPcmBytes: 0,
    lastPreviewBytes: 0,
    lastLivePushMs: 0,
    lastFullPreview: "",
    committed: "",
    partial: "",
    finalText: "",
    toTitle: target?.wireTarget ?? "latest",
    toRunning: target?.running ?? false,
    targetEnvId: target?.environmentId ?? route?.environmentId ?? null,
    targetThreadId: target?.threadId ?? null,
    targetRuntimeMode: target?.runtimeMode ?? "full-access",
    ws: null,
    wsReady: false,
    wsPcm16: true,
    wsPendingChunks: [],
    wsFinishedResolve: null,
    wsFinishedReject: null,
    previewTimer: null,
    previewInFlight: false,
    ended: false,
    aborted: false,
  };
  activeSession = session;

  if (!route) {
    await pushVoiceState({
      id: voiceId,
      st: "error",
      err: "No speech environment linked",
    });
    session.aborted = true;
    activeSession = null;
    return;
  }

  const options = readSpeechOptions();
  const wsStarted = await startStreamingWebSocket(session, route, options);
  if (!wsStarted && !session.aborted && activeSession === session) {
    startFallbackPreviewLoop(session, route, options);
  }
}

export function handleTamaAudioChunk(dataBase64: string): void {
  const session = activeSession;
  if (!session || session.aborted || session.ended) return;
  const raw = decodeBase64ToBytes(dataBase64);
  const decoded = decodeImaAdpcmPacket(raw);
  if (!decoded || decoded.sessionId !== session.bleSessionId) return;

  session.pcmChunks.push(decoded.pcm16);
  session.totalPcmBytes += decoded.pcm16.byteLength;
  if (session.ws) {
    sendWsAudioChunk(session, decoded.pcm16);
  }
}

export async function handleTamaVoiceEnd(params: {
  readonly sessionId: number;
  readonly scopedEnvironmentId: EnvironmentId | null;
}): Promise<void> {
  const session = activeSession;
  if (!session || session.bleSessionId !== params.sessionId || session.aborted) return;
  session.ended = true;
  if (session.previewTimer !== null) {
    clearInterval(session.previewTimer);
    session.previewTimer = null;
  }

  const route = resolveSpeechRoute(session.targetEnvId ?? params.scopedEnvironmentId);
  const options = readSpeechOptions();
  let finalText = "";

  try {
    if (
      session.ws &&
      (session.ws.readyState === WebSocket.OPEN || session.ws.readyState === WebSocket.CONNECTING)
    ) {
      finalText = await new Promise<string>((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error("Voice stream finish timed out")),
          12_000,
        );
        session.wsFinishedResolve = (txt) => {
          clearTimeout(timeout);
          resolve(txt);
        };
        session.wsFinishedReject = (err) => {
          clearTimeout(timeout);
          reject(err);
        };
        if (session.wsReady && session.ws?.readyState === WebSocket.OPEN) {
          try {
            session.ws.send(JSON.stringify({ type: "finish" }));
          } catch (err) {
            clearTimeout(timeout);
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        }
      }).catch(async () => {
        // If WS fails on finish, gracefully fall back to full buffered PCM transcription.
        if (route && session.totalPcmBytes > 0) {
          return transcribeBufferedPcm(
            route,
            concatBytes(session.pcmChunks),
            options,
            session.abort.signal,
          );
        }
        return `${session.committed} ${session.partial}`.trim();
      });
    } else if (route && session.totalPcmBytes > 0) {
      finalText = await transcribeBufferedPcm(
        route,
        concatBytes(session.pcmChunks),
        options,
        session.abort.signal,
      );
    } else {
      finalText = `${session.committed} ${session.partial}`.trim();
    }
  } catch (error) {
    if (session.aborted) return;
    const msg = error instanceof Error ? error.message : String(error);
    cleanupSession(session);
    if (activeSession === session) activeSession = null;
    await pushVoiceState({
      id: session.voiceId,
      st: "error",
      err: msg.slice(0, 56),
    });
    return;
  }

  cleanupSession(session);
  if (activeSession === session) activeSession = null;
  if (session.aborted) return;

  finalText = finalText.trim();
  if (!finalText) {
    await pushVoiceState({
      id: session.voiceId,
      st: "error",
      err: "No speech detected",
    });
    return;
  }

  lastCompletedSession = {
    voiceId: session.voiceId,
    text: finalText,
    targetThreadHint: session.targetThreadHint,
    targetEnvId: session.targetEnvId,
    targetThreadId: session.targetThreadId,
    targetRuntimeMode: session.targetRuntimeMode,
  };

  await pushVoiceState({
    id: session.voiceId,
    st: "text",
    committed: finalText,
    partial: "",
    text: finalText,
    to: session.toTitle,
    run: session.toRunning,
  });
}

export async function handleTamaVoiceAbort(sessionId: number): Promise<void> {
  const session = activeSession;
  if (!session || session.bleSessionId !== sessionId) return;
  session.aborted = true;
  cleanupSession(session);
  activeSession = null;
  await pushVoiceState({
    id: session.voiceId,
    st: "cancelled",
  });
}

export async function handleTamaVoiceCancel(voiceId: number): Promise<void> {
  if (activeSession && activeSession.voiceId === voiceId) {
    activeSession.aborted = true;
    cleanupSession(activeSession);
    activeSession = null;
  }
  if (lastCompletedSession && lastCompletedSession.voiceId === voiceId) {
    lastCompletedSession = null;
  }
  await pushVoiceState({
    id: voiceId,
    st: "cancelled",
  });
}

export async function handleTamaVoiceSend(params: {
  readonly voiceId: number;
  readonly mode: "steer" | "queue" | "";
  readonly targetThreadHint: string;
  readonly voiceModelSelection?: string;
  readonly scopedEnvironmentId: EnvironmentId | null;
}): Promise<void> {
  const pending = lastCompletedSession;
  if (!pending || pending.voiceId !== params.voiceId || !pending.text.trim()) {
    await pushVoiceState({
      id: params.voiceId,
      st: "error",
      err: "Voice draft expired",
    });
    return;
  }

  await pushVoiceState({
    id: params.voiceId,
    st: "sending",
  });

  const resolved = resolveTargetThread(
    pending.targetThreadHint || params.targetThreadHint,
    pending.targetEnvId ?? params.scopedEnvironmentId,
  );
  const environmentId = resolved?.environmentId ?? pending.targetEnvId;
  const threadId = resolved?.threadId ?? pending.targetThreadId;
  if (!environmentId || !threadId) {
    await pushVoiceState({
      id: params.voiceId,
      st: "error",
      err: "No target chat available",
    });
    return;
  }

  const providersForEnv =
    appAtomRegistry.get(environmentPresentations.presentationsWithProvidersAtom).get(environmentId)
      ?.serverConfig?.providers ?? [];
  const { modelSelection } = resolveTamaVoiceModelSelection(
    params.voiceModelSelection ?? "auto",
    providersForEnv,
  );

  try {
    const result = await runAtomCommand(
      appAtomRegistry,
      threadEnvironment.startTurn,
      {
        environmentId,
        input: {
          threadId,
          message: {
            messageId: MessageId.make(uuidv4()),
            role: "user",
            text: pending.text,
            attachments: [],
          },
          ...(modelSelection ? { modelSelection } : {}),
          runtimeMode: resolved?.runtimeMode ?? pending.targetRuntimeMode,
          interactionMode: "default",
          dispatchMode: params.mode || "auto",
          createdAt: new Date().toISOString(),
        },
      },
      { label: "tama-companion.voiceSend", reportFailure: false },
    );

    if (!AsyncResult.isSuccess(result)) {
      await pushVoiceState({
        id: params.voiceId,
        st: "error",
        err: "Failed to send message",
      });
      return;
    }

    lastCompletedSession = null;
    await pushVoiceState({
      id: params.voiceId,
      st: "sent",
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    await pushVoiceState({
      id: params.voiceId,
      st: "error",
      err: msg.slice(0, 56),
    });
  }
}

export function resetTamaVoiceSessions(): void {
  if (activeSession) {
    activeSession.aborted = true;
    cleanupSession(activeSession);
    activeSession = null;
  }
  lastCompletedSession = null;
}
