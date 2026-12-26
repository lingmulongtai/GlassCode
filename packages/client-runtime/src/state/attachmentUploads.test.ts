import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { vi } from "vite-plus/test";
import { ConnectionTransientError } from "../connection/model.ts";
import { translatableError } from "../errors/translatable.ts";

import {
  attachmentUploadError,
  createAttachmentUploadRegistry,
  type AttachmentUploadError,
  type AttachmentUploadStatus,
} from "./attachmentUploads.ts";

interface UploadRequest {
  readonly environmentId: EnvironmentId;
  readonly attachment: { readonly id: string; readonly fileUri: string };
}

const environmentId = EnvironmentId.make("environment-1");
const uploadKey = (environment: EnvironmentId, id: string) => `${environment}:${id}`;

function request(id: string, environment = environmentId): UploadRequest {
  return { environmentId: environment, attachment: { id, fileUri: `file:///documents/${id}.pdf` } };
}

/** The registry over a promise-based transfer, as each client wires its own. */
function createQueue(options: {
  readonly upload: (
    request: UploadRequest,
    signal: AbortSignal,
    onProgress: (progress: number) => void,
  ) => Promise<string>;
  readonly onUploaded?: (
    request: UploadRequest,
    uploadedId: string,
  ) => Effect.Effect<void, AttachmentUploadError>;
  readonly onChange: (statuses: Readonly<Record<string, AttachmentUploadStatus>>) => void;
  readonly concurrencyPerEnvironment?: number;
  readonly progressThrottleMs?: number;
  readonly now?: () => number;
  readonly address?: () => string;
}) {
  return createAttachmentUploadRegistry<UploadRequest>({
    key: (candidate) => uploadKey(candidate.environmentId, candidate.attachment.id),
    environmentId: (candidate) => candidate.environmentId,
    concurrencyPerEnvironment: options.concurrencyPerEnvironment ?? 3,
    ...(options.progressThrottleMs !== undefined
      ? { progressThrottleMs: options.progressThrottleMs }
      : {}),
    ...(options.now ? { now: options.now } : {}),
    upload: (candidate, report) =>
      Effect.tryPromise({
        try: (signal) => options.upload(candidate, signal, report),
        catch: attachmentUploadError,
      }),
    ...(options.onUploaded ? { onUploaded: options.onUploaded } : {}),
    ...(options.address ? { address: options.address } : {}),
    onChange: options.onChange,
  });
}

describe("attachment upload registry", () => {
  it("bounds concurrency, deduplicates updates, and drains all attachments", async () => {
    const gates = new Map<string, ReturnType<typeof Promise.withResolvers<string>>>();
    const fourthStarted = Promise.withResolvers<void>();
    const firstThreeStarted = Promise.withResolvers<void>();
    let active = 0;
    let maximum = 0;
    const upload = vi.fn(async (input: UploadRequest) => {
      active += 1;
      maximum = Math.max(maximum, active);
      const gate = Promise.withResolvers<string>();
      gates.set(input.attachment.id, gate);
      if (gates.size === 3) firstThreeStarted.resolve();
      if (gates.size === 4) fourthStarted.resolve();
      try {
        return await gate.promise;
      } finally {
        active -= 1;
      }
    });
    const queue = createQueue({ upload, onChange: () => {} });
    const requests = [request("one"), request("two"), request("three"), request("four")];
    queue.sync(requests);
    queue.sync(requests);
    await firstThreeStarted.promise;
    expect(upload).toHaveBeenCalledTimes(3);
    gates.get("one")!.resolve("uploaded");
    await fourthStarted.promise;
    for (const gate of gates.values()) gate.resolve("uploaded");
    await queue.settled();
    queue.sync(requests);
    await queue.settled();
    expect(maximum).toBe(3);
    expect(upload).toHaveBeenCalledTimes(4);
    queue.dispose();
  });

  it("cancels on disconnect and resumes from the same local draft on reconnect", async () => {
    const started = Promise.withResolvers<void>();
    let states: Readonly<Record<string, AttachmentUploadStatus>> = {};
    let signal: AbortSignal | undefined;
    const upload = vi.fn(async (_request: UploadRequest, currentSignal: AbortSignal) => {
      signal = currentSignal;
      started.resolve();
      return new Promise<string>((resolve) =>
        currentSignal.addEventListener("abort", () => resolve("aborted"), { once: true }),
      );
    });
    const queue = createQueue({
      upload,
      onChange: (next) => {
        states = next;
      },
    });
    const local = request("offline-draft");
    queue.sync([local]);
    await started.promise;
    queue.sync([]);
    await queue.settled();
    expect(signal?.aborted).toBe(true);
    expect(states).toEqual({});
    upload.mockResolvedValueOnce("uploaded");
    queue.sync([local]);
    await queue.settled();
    expect(upload.mock.calls[1]?.[0]).toBe(local);
    expect(states[uploadKey(environmentId, local.attachment.id)]).toEqual({
      status: "ready",
    });
    expect(local.attachment).toMatchObject({ fileUri: "file:///documents/offline-draft.pdf" });
    queue.dispose();
  });

  it.effect("keeps a running upload through a lost connection and starts the others after it", () =>
    Effect.gen(function* () {
      const runs: Array<PromiseWithResolvers<string> & { readonly id: string }> = [];
      const aborted: string[] = [];
      let address = "http://lan";
      const queue = createQueue({
        upload: ({ attachment: { id } }, signal) => {
          const run = { ...Promise.withResolvers<string>(), id };
          signal.addEventListener("abort", () => aborted.push(id));
          runs.push(run);
          return run.promise;
        },
        onChange: () => {},
        concurrencyPerEnvironment: 2,
        address: () => address,
      });
      const ids = ["running", "broken", "waiting"];
      const requests = ids.map((id) => request(id));
      const statuses = () => ids.map((id) => queue.status(uploadKey(environmentId, id))?.status);
      const disconnected = new Set([environmentId]);
      queue.sync(requests);
      queue.sync(requests, disconnected);
      runs[1]!.reject(new ConnectionTransientError({ reason: "transport", detail: "Lost" }));
      runs[0]!.resolve("uploaded");
      yield* Effect.promise(() => queue.settled());
      expect(aborted).toEqual([]);
      expect(runs).toHaveLength(2);
      expect(statuses()).toEqual(["ready", undefined, undefined]);

      queue.sync(requests);
      expect(runs.slice(2).map((run) => run.id)).toEqual(["broken", "waiting"]);
      queue.sync(requests, disconnected);
      const refused = queue.current(uploadKey(environmentId, "waiting"))!;
      runs[3]!.reject(new Error("Upload rejected (413)"));
      yield* Fiber.await(refused);
      // The other transfer still sends to the address that is gone. It stays for a waiting send.
      address = "http://relay";
      const send = yield* Effect.forkChild(queue.upload(requests[1]!), { startImmediately: true });
      queue.sync(requests);
      expect(runs).toHaveLength(4);
      yield* Fiber.interrupt(send);
      queue.sync(requests);
      expect(runs.slice(4).map((run) => run.id)).toEqual(["broken"]);
      runs[4]!.resolve("uploaded");
      yield* Effect.promise(() => queue.settled());
      expect(aborted).toEqual(["broken"]);
      expect(statuses()).toEqual(["ready", "ready", "failed"]);
      queue.dispose();
    }),
  );

  it("retries a failed attachment when the worker restores requests after reconnect", async () => {
    let states: Readonly<Record<string, AttachmentUploadStatus>> = {};
    const upload = vi
      .fn()
      .mockRejectedValueOnce(new Error("Disconnected"))
      .mockResolvedValue("uploaded");
    const queue = createQueue({
      upload,
      onChange: (next) => {
        states = next;
      },
    });
    const local = request("failed-upload");
    const key = uploadKey(environmentId, local.attachment.id);
    queue.sync([local]);
    await queue.settled();
    expect(states[key]?.status).toBe("failed");
    queue.sync([local]);
    await queue.settled();
    expect(upload).toHaveBeenCalledTimes(1);
    queue.sync([]);
    queue.sync([local]);
    await queue.settled();
    expect(upload).toHaveBeenCalledTimes(2);
    expect(states[key]?.status).toBe("ready");
    queue.dispose();
  });

  it("keeps failures stable until retry and reports bounded progress", async () => {
    let states: Readonly<Record<string, AttachmentUploadStatus>> = {};
    const progress: number[] = [];
    const upload = vi.fn(
      async (
        _request: UploadRequest,
        _signal: AbortSignal,
        report: (value: number) => void,
      ): Promise<string> => {
        report(0.12);
        report(0.13);
        report(1.1);
        throw translatableError("Server unavailable");
      },
    );
    const queue = createQueue({
      upload,
      onChange: (next) => {
        states = next;
        const state = next[uploadKey(environmentId, "file")];
        if (state?.status === "uploading") progress.push(state.progress);
      },
    });
    queue.sync([request("file")]);
    await queue.settled();
    queue.sync([request("file")]);
    expect(upload).toHaveBeenCalledOnce();
    expect(states[uploadKey(environmentId, "file")]).toEqual({
      status: "failed",
      reason: "Server unavailable",
      i18nMessage: ["Server unavailable"],
    });
    expect(progress).toEqual([0, 0.12, 1]);
    upload.mockImplementationOnce(async (_request, _signal, report) => {
      report(0.5);
      return "uploaded";
    });
    queue.retry(uploadKey(environmentId, "file"));
    expect(states[uploadKey(environmentId, "file")]).toEqual({
      status: "uploading",
      progress: 0.5,
      retrying: true,
    });
    await queue.settled();
    expect(states[uploadKey(environmentId, "file")]).toEqual({ status: "ready" });
    queue.dispose();
  });

  it.effect("joins a send to the running upload instead of uploading again", () =>
    Effect.gen(function* () {
      const gate = Promise.withResolvers<string>();
      const started = Promise.withResolvers<void>();
      const uploaded = vi.fn();
      const upload = vi.fn(async () => {
        started.resolve();
        return gate.promise;
      });
      let states: Readonly<Record<string, AttachmentUploadStatus>> = {};
      const queue = createQueue({
        upload,
        onUploaded: uploaded,
        onChange: (next) => {
          states = next;
        },
      });
      const local = request("video");
      queue.sync([local]);
      yield* Effect.promise(() => started.promise);
      // Sending hands the attachment from the draft to the outbox, which uploads it too.
      const sent = yield* Effect.forkChild(queue.upload(local), { startImmediately: true });
      queue.sync([]);
      gate.resolve("uploaded-1");
      expect(yield* Fiber.join(sent)).toBe("uploaded-1");
      expect(upload).toHaveBeenCalledOnce();
      expect(uploaded).toHaveBeenCalledExactlyOnceWith(local, "uploaded-1");
      yield* Effect.promise(() => queue.settled());
      expect(states).toEqual({});
      queue.dispose();
    }),
  );

  it("marks excess uploads as queued until a concurrency slot frees up, and cancels queued removals", async () => {
    const gates = new Map<string, ReturnType<typeof Promise.withResolvers<string>>>();
    const firstTwoStarted = Promise.withResolvers<void>();
    const thirdStarted = Promise.withResolvers<void>();
    let statuses: Readonly<Record<string, AttachmentUploadStatus>> = {};
    const upload = vi.fn(async (input: UploadRequest) => {
      const gate = Promise.withResolvers<string>();
      gates.set(input.attachment.id, gate);
      if (gates.size === 2) firstTwoStarted.resolve();
      if (gates.size === 3) thirdStarted.resolve();
      return gate.promise;
    });
    const queue = createQueue({
      upload,
      concurrencyPerEnvironment: 2,
      onChange: (next) => {
        statuses = next;
      },
    });
    const r1 = request("one");
    const r2 = request("two");
    const r3 = request("three");
    const r4 = request("four");
    queue.sync([r1, r2, r3, r4]);
    await firstTwoStarted.promise;

    expect(statuses[uploadKey(environmentId, "one")]).toEqual({ status: "uploading", progress: 0 });
    expect(statuses[uploadKey(environmentId, "two")]).toEqual({ status: "uploading", progress: 0 });
    expect(statuses[uploadKey(environmentId, "three")]).toEqual({ status: "queued" });
    expect(statuses[uploadKey(environmentId, "four")]).toEqual({ status: "queued" });

    // Removing a queued upload drops it without ever invoking its transport.
    queue.sync([r1, r2, r3]);
    expect(statuses[uploadKey(environmentId, "four")]).toBeUndefined();

    gates.get("one")!.resolve("uploaded-1");
    await thirdStarted.promise;
    expect(statuses[uploadKey(environmentId, "three")]).toEqual({
      status: "uploading",
      progress: 0,
    });

    gates.get("two")!.resolve("uploaded-2");
    gates.get("three")!.resolve("uploaded-3");
    await queue.settled();

    expect(upload).toHaveBeenCalledTimes(3);
    expect(statuses[uploadKey(environmentId, "three")]).toEqual({ status: "ready" });
    queue.dispose();
  });

  it("throttles per-file progress updates, flushes the trailing value and 100%, and cleans up on cancel", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000);
      const gate = Promise.withResolvers<string>();
      let reportProgress: ((progress: number) => void) | undefined;
      const reported: number[] = [];
      const cancelledAfterRemoval: AttachmentUploadStatus[] = [];
      let cancelledRemoved = false;
      let latestStatus: AttachmentUploadStatus | undefined;

      const upload = vi.fn(
        async (
          _request: UploadRequest,
          signal: AbortSignal,
          report: (progress: number) => void,
        ) => {
          reportProgress = report;
          signal.addEventListener("abort", () => gate.reject(new Error("aborted")), { once: true });
          return gate.promise;
        },
      );
      const queue = createQueue({
        upload,
        progressThrottleMs: 100,
        onChange: (next) => {
          latestStatus = next[uploadKey(environmentId, "large")];
          if (latestStatus?.status === "uploading") {
            reported.push(latestStatus.progress);
          }
          const cancelled = next[uploadKey(environmentId, "cancelled")];
          if (cancelledRemoved && cancelled) {
            cancelledAfterRemoval.push(cancelled);
          }
        },
      });

      queue.sync([request("large")]);
      await Promise.resolve();
      expect(reported).toEqual([0]);

      // First progress emits immediately; rapid updates within 100ms coalesce into one trailing emit.
      reportProgress!(0.1);
      await vi.advanceTimersByTimeAsync(20);
      reportProgress!(0.15);
      await vi.advanceTimersByTimeAsync(20);
      reportProgress!(0.29);
      expect(reported).toEqual([0, 0.1]);

      await vi.advanceTimersByTimeAsync(60);
      expect(reported).toEqual([0, 0.1, 0.29]);

      // Another burst before 100% is flushed immediately when 1.0 arrives.
      await vi.advanceTimersByTimeAsync(30);
      reportProgress!(0.55);
      expect(reported).toEqual([0, 0.1, 0.29]);
      await vi.advanceTimersByTimeAsync(10);
      reportProgress!(1);
      expect(reported).toEqual([0, 0.1, 0.29, 1]);

      // Cancelling while a trailing timer is armed must not emit after removal.
      const cancelGate = Promise.withResolvers<string>();
      let reportSecond: ((progress: number) => void) | undefined;
      upload.mockImplementationOnce(async (_request, signal, report) => {
        reportSecond = report;
        signal.addEventListener("abort", () => cancelGate.reject(new Error("aborted")), {
          once: true,
        });
        return cancelGate.promise;
      });
      const second = request("cancelled");
      queue.sync([request("large"), second]);
      await Promise.resolve();
      reportSecond!(0.2);
      await vi.advanceTimersByTimeAsync(10);
      reportSecond!(0.4);
      cancelledRemoved = true;
      queue.sync([request("large")]);
      await vi.advanceTimersByTimeAsync(200);
      expect(queue.status(uploadKey(environmentId, "cancelled"))).toBeUndefined();
      expect(cancelledAfterRemoval).toEqual([]);

      gate.resolve("uploaded");
      await queue.settled();
      queue.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
