import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Scheduler from "effect/Scheduler";
import * as SqlClient from "effect/sql/SqlClient";
import * as Tracer from "effect/Tracer";

import { parseRateTable, priceUsageWithCacheSavings } from "../../usage/usagePricing.ts";

import {
  antigravityRateModel,
  decodeAntigravityUsageCache,
  encodeAntigravityUsageCache,
  makeAntigravityUsageCache,
  readAntigravityUsage,
  readAntigravityUsageFromCache,
} from "./antigravityUsageReader.ts";

const openDatabase = Effect.fn("openDatabase")(function* (filename: string) {
  const context = yield* Layer.build(NodeSqliteClient.layer({ filename }));
  const sql = Context.get(context, SqlClient.SqlClient);
  return {
    exec: (statement: string) => sql.unsafe(statement),
    run: (statement: string, params: ReadonlyArray<unknown>) => sql.unsafe(statement, params),
  };
});

const seedDatabase = <E>(
  filename: string,
  seed: (db: Effect.Success<ReturnType<typeof openDatabase>>) => Effect.Effect<void, E>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      yield* seed(yield* openDatabase(filename));
    }),
  );

const tempDir = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* fileSystem.makeTempDirectoryScoped({ prefix: "usage-reader-test-" });
});

function protoNumber(field: number, value: number): number[] {
  const varint = (number: number) => {
    const bytes: number[] = [];
    do {
      const byte = number % 128;
      number = Math.floor(number / 128);
      bytes.push(byte + (number > 0 ? 128 : 0));
    } while (number > 0);
    return bytes;
  };
  return [...varint(field * 8), ...varint(value)];
}

function protoBytes(field: number, bytes: readonly number[]): number[] {
  const encoded = protoNumber(field, bytes.length);
  encoded[0] = encoded[0]! + 2;
  return [...encoded, ...bytes];
}

function protoText(field: number, value: string): number[] {
  return protoBytes(field, [...Buffer.from(value)]);
}

const TABLES =
  "CREATE TABLE gen_metadata (idx INTEGER, data BLOB); CREATE TABLE steps (idx INTEGER, metadata BLOB)";

const createTables = (db: Effect.Success<ReturnType<typeof openDatabase>>) =>
  Effect.forEach(TABLES.split("; "), db.exec, { discard: true });

const countResolutions = <A, E, R>(effect: Effect.Effect<A, E, R>) => {
  let count = 0;
  const tracer = Tracer.make({
    span: (options) => {
      if (options.name === "readAntigravityUsage.resolveCandidates") count += 1;
      return new Tracer.NativeSpan(options);
    },
  });
  return effect.pipe(
    Effect.withTracer(tracer),
    Effect.map((result) => ({ result, resolutions: count })),
  );
};

const records = (result: Pick<Effect.Success<ReturnType<typeof readAntigravityUsage>>, "files">) =>
  result.files.flatMap((file) => file.records);

describe("readAntigravityUsage", () => {
  it.effect(
    "deduplicates Antigravity generation and step usage while preserving retry model and token buckets",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const dir = yield* tempDir;
        const stamp = protoNumber(1, 1780000000);
        const usage = [
          ...protoNumber(2, 100),
          ...protoNumber(3, 40),
          ...protoNumber(4, 5),
          ...protoNumber(5, 20),
          ...protoNumber(9, 10),
          ...protoText(11, "response-1"),
        ];
        const retry = [
          ...protoNumber(1, 1026),
          ...protoNumber(2, 12),
          ...protoNumber(3, 3),
          ...protoText(11, "retry-1"),
        ];
        const generation = protoBytes(1, [
          ...protoBytes(4, usage),
          ...protoText(19, "Gemini 3 Pro"),
          ...protoBytes(9, protoBytes(4, stamp)),
        ]);
        const step = [
          ...protoBytes(9, usage),
          ...protoBytes(8, stamp),
          ...protoBytes(28, protoBytes(2, retry)),
        ];
        yield* seedDatabase(path.join(dir, "session-1.db"), (db) =>
          Effect.gen(function* () {
            yield* createTables(db);
            yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
              0,
              new Uint8Array(generation),
            ]);
            yield* db.run("INSERT INTO steps VALUES (?, ?)", [0, new Uint8Array(step)]);
          }),
        );
        const result = yield* readAntigravityUsage(dir, 0);
        assert.deepStrictEqual(result.errors, []);
        const read = records(result);
        assert.strictEqual(read.length, 2);
        const main = read.find((record) => record.model === "gemini-3-pro");
        assert.isDefined(main);
        assert.strictEqual(main?.timestampMs, 1780000000000);
        assert.strictEqual(main?.sessionId, "session-1");
        assert.deepStrictEqual(main?.totals, {
          uncachedInputTokens: 100,
          cachedInputTokens: 20,
          cacheCreationTokens: 5,
          outputTokens: 40,
          reasoningTokens: 10,
        });
        assert.strictEqual(
          read.find((record) => record.model === "claude-opus-4-6")?.totals.uncachedInputTokens,
          12,
        );
        assert.deepStrictEqual(records(yield* readAntigravityUsage(dir, 1780000000001)), []);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("uses the matching Antigravity generation model for each model-less step", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const dir = yield* tempDir;
      yield* seedDatabase(path.join(dir, "model-switch.db"), (db) =>
        Effect.gen(function* () {
          yield* createTables(db);
          for (const [idx, name] of ["Gemini 3 Pro", "Claude Opus 4.6"].entries()) {
            yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
              idx,
              new Uint8Array(protoBytes(1, protoText(19, name))),
            ]);
            yield* db.run("INSERT INTO steps VALUES (?, ?)", [
              idx,
              new Uint8Array(protoBytes(9, protoNumber(2, 10 + idx))),
            ]);
          }
        }),
      );
      const result = yield* readAntigravityUsage(dir, 0);
      assert.deepStrictEqual(result.errors, []);
      assert.deepStrictEqual(
        records(result).map((record) => record.model),
        ["gemini-3-pro", "claude-opus-4-6"],
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("prices Antigravity effort and routing variants at their base model", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const dir = yield* tempDir;
      yield* seedDatabase(path.join(dir, "variants.db"), (db) =>
        Effect.gen(function* () {
          yield* createTables(db);
          yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
            0,
            new Uint8Array(protoBytes(1, protoText(19, "Gemini 3.7 Flash Control"))),
          ]);
          yield* db.run("INSERT INTO steps VALUES (?, ?)", [
            0,
            new Uint8Array(protoBytes(9, protoNumber(2, 10))),
          ]);
          yield* db.run("INSERT INTO steps VALUES (?, ?)", [
            1,
            new Uint8Array(protoBytes(9, [...protoNumber(1, 1319), ...protoNumber(2, 11)])),
          ]);
          yield* db.run("INSERT INTO steps VALUES (?, ?)", [
            2,
            new Uint8Array(protoBytes(9, [...protoNumber(1, 1132), ...protoNumber(2, 12)])),
          ]);
          // A model-less step that only learns its model by merging with a named generation.
          yield* db.run("INSERT INTO steps VALUES (?, ?)", [
            5,
            new Uint8Array(protoBytes(9, [...protoNumber(2, 100), ...protoText(11, "response")])),
          ]);
          yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
            3,
            new Uint8Array(
              protoBytes(1, [
                ...protoText(19, "Gemini 3.8 Flash High"),
                ...protoBytes(4, [...protoNumber(2, 100), ...protoText(11, "response")]),
              ]),
            ),
          ]);
          yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
            4,
            new Uint8Array(
              protoBytes(1, [
                ...protoText(19, "gemini-4-neon-h"),
                ...protoBytes(4, [...protoNumber(2, 20), ...protoText(11, "response-h")]),
              ]),
            ),
          ]);
          yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
            6,
            new Uint8Array(
              protoBytes(1, [
                ...protoText(19, "gemini-4-neon-xhigh"),
                ...protoBytes(4, [...protoNumber(2, 15), ...protoText(11, "response-xhigh")]),
              ]),
            ),
          ]);
          yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
            7,
            new Uint8Array(
              protoBytes(1, [
                ...protoText(19, "gemini-4-neon-c"),
                ...protoBytes(4, [...protoNumber(2, 25), ...protoText(11, "response-c")]),
              ]),
            ),
          ]);
          yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
            8,
            new Uint8Array(
              protoBytes(1, [
                ...protoText(19, "gemini-4-hydrogen-tiered-high"),
                ...protoBytes(4, [...protoNumber(2, 30), ...protoText(11, "response-tiered")]),
              ]),
            ),
          ]);
        }),
      );
      const result = yield* readAntigravityUsage(dir, 0);
      assert.deepStrictEqual(result.errors, []);
      assert.deepStrictEqual(
        records(result).map((record) => [record.model, record.rateModel]),
        [
          ["gemini-3.7-flash-control", "gemini-3.7-flash"],
          ["gemini-3.8-flash-medium", "gemini-3.8-flash"],
          ["gemini-3.5-flash-high", "gemini-3.5-flash"],
          ["gemini-3.8-flash-high", "gemini-3.8-flash"],
          ["gemini-4-neon-h", "gemini-4-neon"],
          ["gemini-4-neon-xhigh", "gemini-4-neon"],
          ["gemini-4-neon-c", "gemini-4-neon"],
          ["gemini-4-hydrogen-tiered-high", "gemini-4-hydrogen"],
        ],
      );
      const table = parseRateTable({
        "gemini-3.7-flash": { input_cost_per_token: 0.75e-6, output_cost_per_token: 3.75e-6 },
        "gemini-3.8-flash": { input_cost_per_token: 0.75e-6, output_cost_per_token: 3.75e-6 },
        "gemini-3.5-flash": { input_cost_per_token: 0.5e-6, output_cost_per_token: 3e-6 },
        "gemini-4-neon": { input_cost_per_token: 2e-6, output_cost_per_token: 12e-6 },
        "gemini-4-hydrogen": { input_cost_per_token: 1e-6, output_cost_per_token: 6e-6 },
      });
      const priced = records(result).map((record) => priceUsageWithCacheSavings(table, record));
      assert.deepStrictEqual(
        priced.map(({ costSource }) => costSource),
        Array(8).fill("modelPriced"),
      );
      for (const [index, expected] of [
        7.5e-6, 8.25e-6, 6e-6, 75e-6, 40e-6, 30e-6, 50e-6, 30e-6,
      ].entries()) {
        assert.closeTo(priced[index]!.costUsd, expected, 1e-12);
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it("normalizes stacked effort and routing suffixes without stripping non-Gemini -h or unrelated -max ids", () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["gemini-4-neon-xhigh", "gemini-4-neon"],
      ["gemini-neon-xhigh", "gemini-4-neon"],
      ["gemini-helium-tiered-xhigh", "gemini-helium"],
      ["gemini-helium-xhigh", "gemini-helium"],
      ["gemini-4-helium", "gemini-helium"],
      ["gemini-4-helium-tiered-high", "gemini-helium"],
      ["gemini-4-neon-max", "gemini-4-neon"],
      ["gemini-4-neon-c", "gemini-4-neon"],
      ["gemini-4-neon-b", "gemini-4-neon"],
      ["gemini-4-neon-h", "gemini-4-neon"],
      ["gemini-4-hydrogen-tiered-high", "gemini-4-hydrogen"],
      ["gemini-4-neon-tiered-xhigh", "gemini-4-neon"],
      ["claude-opus-5-5-xhigh", "claude-opus-5-5"],
      ["claude-opus-5-5-max", "claude-opus-5-5"],
      ["qwen3-max", "qwen3-max"],
      ["qwen3-max-thinking", "qwen3-max"],
      ["glm-4.7-h", "glm-4.7-h"],
      ["gemini-3-flash-agent-a", "gemini-3.5-flash"],
      ["gemini-3.7-flash-safety-le", "gemini-3.7-flash"],
      ["gemini-pro-orchestrator-neon", "gemini-4-neon"],
      ["gemini-pro-orchestrator-argon", "gemini-4-argon"],
      ["gemini-pro-orchestrator-g1-pro", "gemini-4-argon"],
      ["gemini-pro-orchestrator", "gemini-4-carbon"],
      ["gemini-3-flash-high", "gemini-3-flash-preview"],
    ];
    for (const [input, expected] of cases) {
      assert.strictEqual(antigravityRateModel(input), expected, input);
    }
  });

  it.effect(
    "resolves mixed gemini-4-neon/xhigh under modelId 1535 and unnamed 1530/1534 steps",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const dir = yield* tempDir;
        const dbPath = path.join(dir, "neon-1535.db");
        yield* seedDatabase(dbPath, (db) =>
          Effect.gen(function* () {
            yield* createTables(db);
            for (const [idx, name] of ["gemini-4-neon", "gemini-4-neon-xhigh"].entries()) {
              yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
                idx,
                new Uint8Array(
                  protoBytes(1, [
                    ...protoText(19, name),
                    ...protoNumber(3, 1535),
                    ...protoBytes(4, [...protoNumber(2, 10), ...protoText(11, `named-${idx}`)]),
                  ]),
                ),
              ]);
            }
            for (const [idx, modelId] of [
              [5, 1535],
              [6, 1530],
              [7, 1534],
            ] as const) {
              yield* db.run("INSERT INTO steps VALUES (?, ?)", [
                idx,
                new Uint8Array(
                  protoBytes(9, [
                    ...protoNumber(1, modelId),
                    ...protoNumber(2, 10),
                    ...protoText(11, `unnamed-${modelId}`),
                  ]),
                ),
              ]);
            }
          }),
        );
        const cache = makeAntigravityUsageCache();
        const result = yield* readAntigravityUsage(dir, 0, cache);
        assert.deepStrictEqual(result.errors, []);
        const byKey = new Map(
          records(result).map((record) => [
            record.dedupeKey,
            { model: record.model, rateModel: record.rateModel ?? record.model },
          ]),
        );
        assert.deepStrictEqual(byKey.get("antigravity:11:named-0"), {
          model: "gemini-4-neon",
          rateModel: "gemini-4-neon",
        });
        assert.deepStrictEqual(byKey.get("antigravity:11:named-1"), {
          model: "gemini-4-neon-xhigh",
          rateModel: "gemini-4-neon",
        });
        assert.deepStrictEqual(byKey.get("antigravity:11:unnamed-1535"), {
          model: "gemini-4-neon",
          rateModel: "gemini-4-neon",
        });
        assert.deepStrictEqual(byKey.get("antigravity:11:unnamed-1530"), {
          model: "gemini-4-hydrogen",
          rateModel: "gemini-4-hydrogen",
        });
        assert.deepStrictEqual(byKey.get("antigravity:11:unnamed-1534"), {
          model: "gemini-4-neon",
          rateModel: "gemini-4-neon",
        });
        const cachedModels = [...cache.databases.values()][0]?.data?.models;
        assert.strictEqual(cachedModels?.get(1535), "gemini-4-neon");
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "prefers the canonical base model regardless of record or database order for shared modelId 1535",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const singleDir = yield* tempDir;
        yield* seedDatabase(path.join(singleDir, "single.db"), (db) =>
          Effect.gen(function* () {
            yield* createTables(db);
            for (const [idx, name] of ["gemini-4-neon-xhigh", "gemini-4-neon"].entries()) {
              yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
                idx,
                new Uint8Array(
                  protoBytes(1, [
                    ...protoText(19, name),
                    ...protoNumber(3, 1535),
                    ...protoBytes(4, [...protoNumber(2, 10), ...protoText(11, `single-${idx}`)]),
                  ]),
                ),
              ]);
            }
            yield* db.run("INSERT INTO steps VALUES (?, ?)", [
              5,
              new Uint8Array(
                protoBytes(9, [
                  ...protoNumber(1, 1535),
                  ...protoNumber(2, 10),
                  ...protoText(11, "single-unnamed"),
                ]),
              ),
            ]);
          }),
        );
        const singleCache = makeAntigravityUsageCache();
        const singleResult = yield* readAntigravityUsage(singleDir, 0, singleCache);
        assert.deepStrictEqual(singleResult.errors, []);
        assert.strictEqual(
          records(singleResult).find(
            (record) => record.dedupeKey === "antigravity:11:single-unnamed",
          )?.model,
          "gemini-4-neon",
        );
        assert.strictEqual(
          [...singleCache.databases.values()][0]?.data?.models.get(1535),
          "gemini-4-neon",
        );

        const multiDir = yield* tempDir;
        yield* seedDatabase(path.join(multiDir, "a-variant.db"), (db) =>
          Effect.gen(function* () {
            yield* createTables(db);
            yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
              0,
              new Uint8Array(
                protoBytes(1, [
                  ...protoText(19, "gemini-4-neon-xhigh"),
                  ...protoNumber(3, 1535),
                  ...protoBytes(4, [...protoNumber(2, 10), ...protoText(11, "multi-variant")]),
                ]),
              ),
            ]);
            yield* db.run("INSERT INTO steps VALUES (?, ?)", [
              1,
              new Uint8Array(
                protoBytes(9, [
                  ...protoNumber(1, 1535),
                  ...protoNumber(2, 10),
                  ...protoText(11, "multi-unnamed"),
                ]),
              ),
            ]);
          }),
        );
        yield* seedDatabase(path.join(multiDir, "b-base.db"), (db) =>
          Effect.gen(function* () {
            yield* createTables(db);
            yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
              0,
              new Uint8Array(
                protoBytes(1, [
                  ...protoText(19, "gemini-4-neon"),
                  ...protoNumber(3, 1535),
                  ...protoBytes(4, [...protoNumber(2, 10), ...protoText(11, "multi-base")]),
                ]),
              ),
            ]);
          }),
        );
        const multiResult = yield* readAntigravityUsage(multiDir, 0);
        assert.deepStrictEqual(multiResult.errors, []);
        assert.strictEqual(
          records(multiResult).find((record) => record.dedupeKey === "antigravity:11:multi-unnamed")
            ?.model,
          "gemini-4-neon",
        );
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "prices Antigravity Gemini -b variants and their unnamed model id at the base rate",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const dir = yield* tempDir;
        yield* seedDatabase(path.join(dir, "neon-b.db"), (db) =>
          Effect.gen(function* () {
            yield* createTables(db);
            for (const [idx, name] of ["gemini-4-neon", "gemini-4-neon-b"].entries()) {
              yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
                idx,
                new Uint8Array(
                  protoBytes(1, [
                    ...protoText(19, name),
                    ...protoNumber(3, 1532),
                    ...protoBytes(4, [...protoNumber(2, 10), ...protoText(11, `named-${idx}`)]),
                  ]),
                ),
              ]);
            }
            yield* db.run("INSERT INTO steps VALUES (?, ?)", [
              5,
              new Uint8Array(
                protoBytes(9, [
                  ...protoNumber(1, 1532),
                  ...protoNumber(2, 10),
                  ...protoText(11, "unnamed"),
                ]),
              ),
            ]);
          }),
        );
        const result = yield* readAntigravityUsage(dir, 0);
        assert.deepStrictEqual(result.errors, []);
        assert.deepStrictEqual(
          records(result).map((record) => record.rateModel ?? record.model),
          ["gemini-4-neon", "gemini-4-neon", "gemini-4-neon"],
        );
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "reads Antigravity step-only stores, skips index files and reports malformed databases",
    () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* tempDir;
        // agy 1.5.x keeps this index beside its conversations; it is not a conversation store.
        yield* seedDatabase(path.join(dir, "conversation_summaries.db"), (db) =>
          db.exec(
            "CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, title TEXT, step_count INTEGER)",
          ),
        );
        yield* seedDatabase(path.join(dir, "steps.db"), (db) =>
          Effect.gen(function* () {
            yield* db.exec("CREATE TABLE steps (idx INTEGER, metadata BLOB)");
            const usage = [...protoNumber(1, 246), ...protoNumber(2, 10), ...protoNumber(3, 5)];
            yield* db.run("INSERT INTO steps VALUES (?, ?)", [
              0,
              new Uint8Array([
                ...protoBytes(9, usage),
                ...protoBytes(8, protoNumber(1, 1780000000)),
              ]),
            ]);
          }),
        );
        yield* fileSystem.writeFileString(path.join(dir, "broken.db"), "not a sqlite database");
        // Integer 1 must stay rejected as non-blob rather than colliding with the oversized sentinel.
        yield* seedDatabase(path.join(dir, "non-blob.db"), (db) =>
          Effect.gen(function* () {
            yield* createTables(db);
            yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [0, 1]);
          }),
        );
        const result = yield* readAntigravityUsage(dir, 0);
        assert.deepStrictEqual(result.errors, [
          path.join(dir, "broken.db"),
          path.join(dir, "non-blob.db"),
        ]);
        assert.strictEqual(records(result)[0]?.model, "gemini-2.5-pro");
        assert.strictEqual(records(result)[0]?.totals.outputTokens, 5);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "persists and reloads the Antigravity usage cache and serves fromMemory reads without disk I/O",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const fs = yield* FileSystem.FileSystem;
        const dir = yield* fs.realPath(yield* tempDir);
        const stamp1 = [...protoNumber(1, 1780000000), ...protoNumber(2, 0)];
        const stamp2 = [...protoNumber(1, 1780500000), ...protoNumber(2, 0)];
        const usage1 = [...protoNumber(1, 1026), ...protoNumber(2, 50), ...protoText(11, "r-1")];
        const usage2 = [...protoNumber(1, 1026), ...protoNumber(2, 80), ...protoText(11, "r-2")];
        yield* seedDatabase(path.join(dir, "cached-session.db"), (db) =>
          Effect.gen(function* () {
            yield* createTables(db);
            yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
              0,
              new Uint8Array(
                protoBytes(1, [
                  ...protoBytes(4, usage1),
                  ...protoText(19, "Claude Opus 4.6"),
                  ...protoBytes(9, protoBytes(4, stamp1)),
                ]),
              ),
            ]);
            yield* db.run("INSERT INTO steps VALUES (?, ?)", [
              0,
              new Uint8Array([...protoBytes(9, usage2), ...protoBytes(8, stamp2)]),
            ]);
          }),
        );
        yield* seedDatabase(path.join(dir, "empty-session.db"), (db) => createTables(db));

        // Equal-quality cross-file dedupe across nested dir `a/nested.db` vs sibling `a-db.db`:
        // disk walk visits `a/nested.db` before `a-db.db`, and cache reload must assign the same owner.
        const nestedDir = path.join(dir, "a");
        yield* fs.makeDirectory(nestedDir);
        const sharedUsageNested = [
          ...protoNumber(1, 1026),
          ...protoNumber(2, 30),
          ...protoText(11, "r-shared"),
        ];
        const sharedUsageSibling = [
          ...protoNumber(1, 246),
          ...protoNumber(2, 30),
          ...protoText(11, "r-shared"),
        ];
        yield* seedDatabase(path.join(nestedDir, "nested.db"), (db) =>
          Effect.gen(function* () {
            yield* createTables(db);
            yield* db.run("INSERT INTO steps VALUES (?, ?)", [
              0,
              new Uint8Array([...protoBytes(9, sharedUsageNested), ...protoBytes(8, stamp1)]),
            ]);
          }),
        );
        yield* seedDatabase(path.join(dir, "a-db.db"), (db) =>
          Effect.gen(function* () {
            yield* createTables(db);
            yield* db.run("INSERT INTO steps VALUES (?, ?)", [
              0,
              new Uint8Array([...protoBytes(9, sharedUsageSibling), ...protoBytes(8, stamp1)]),
            ]);
          }),
        );

        const firstCache = makeAntigravityUsageCache();
        const first = yield* readAntigravityUsage(dir, 0, firstCache);
        assert.isTrue(firstCache.dirty);
        assert.strictEqual(records(first).length, 3);
        const diskShared = records(first).find(
          (record) => record.dedupeKey === "antigravity:11:r-shared",
        );
        assert.strictEqual(diskShared?.sessionId, "nested");
        assert.strictEqual(diskShared?.model, "claude-opus-4-6");

        const reloadCache = (source: ReturnType<typeof makeAntigravityUsageCache>) => {
          const next = makeAntigravityUsageCache();
          for (const [canonical, entry] of decodeAntigravityUsageCache(
            JSON.parse(encodeAntigravityUsageCache(source)),
          )) {
            next.databases.set(canonical, entry);
          }
          return next;
        };

        const encodedPayload = JSON.parse(encodeAntigravityUsageCache(firstCache)) as {
          readonly databases: Record<string, { readonly c?: unknown[][] }>;
        };
        const reloadedCache = reloadCache(firstCache);

        const { result: fromMemoryFull, resolutions: provisionalFirst } = yield* countResolutions(
          readAntigravityUsageFromCache([dir], 0, reloadedCache),
        );
        assert.strictEqual(provisionalFirst, 1);
        assert.strictEqual(reloadedCache.resolved, undefined);
        assert.strictEqual(reloadedCache.lastScannedAtMs, 0);
        const cachedShared = records(fromMemoryFull).find(
          (record) => record.dedupeKey === "antigravity:11:r-shared",
        );
        assert.strictEqual(cachedShared?.sessionId, diskShared?.sessionId);
        assert.strictEqual(cachedShared?.model, diskShared?.model);
        assert.deepStrictEqual(
          records(fromMemoryFull).map((record) => [
            record.dedupeKey,
            record.totals.uncachedInputTokens,
          ]),
          [
            ["antigravity:11:r-shared", 30],
            ["antigravity:11:r-2", 80],
            ["antigravity:11:r-1", 50],
          ],
        );

        // Negative token counts in persisted cache entries are rejected rather than reused.
        const corruptedKey = path.join(dir, "cached-session.db");
        const corruptedRow = [...(encodedPayload.databases[corruptedKey]?.c?.[0] ?? [])];
        corruptedRow[3] = -50;
        const corruptedDecoded = decodeAntigravityUsageCache({
          ...encodedPayload,
          databases: {
            ...encodedPayload.databases,
            [corruptedKey]: { ...encodedPayload.databases[corruptedKey], c: [corruptedRow] },
          },
        });
        assert.isFalse(corruptedDecoded.has(corruptedKey));

        // Stale v2/v3 caches hold model-id maps learned before gemini-*-b/c/xhigh resolved to their base model.
        for (const [staleVersion, poisonedId] of [
          [2, 1532],
          [3, 1535],
        ] as const) {
          const staleModels = {
            ...encodedPayload.databases[corruptedKey],
            m: [[poisonedId, null]],
          };
          assert.strictEqual(
            decodeAntigravityUsageCache({
              ...encodedPayload,
              version: staleVersion,
              databases: { ...encodedPayload.databases, [corruptedKey]: staleModels },
            }).size,
            0,
          );
        }

        const { result: fromMemoryWindowed, resolutions: provisionalSecond } =
          yield* countResolutions(
            readAntigravityUsageFromCache([dir], 1780400000000, reloadedCache),
          );
        assert.strictEqual(provisionalSecond, 0);
        assert.deepStrictEqual(
          records(fromMemoryWindowed).map((record) => record.dedupeKey),
          ["antigravity:11:r-2"],
        );

        // Provisional reads never publish a snapshot; the unchanged exact follow-up reuses their resolution.
        assert.strictEqual(reloadedCache.resolved, undefined);
        const { result: second, resolutions: exactFollowup } = yield* countResolutions(
          readAntigravityUsage(dir, 0, reloadedCache),
        );
        assert.strictEqual(exactFollowup, 0);
        assert.strictEqual(reloadedCache.provisional, undefined);
        assert.isFalse(reloadedCache.dirty);
        assert.deepStrictEqual(second.files, first.files);

        // Symlinked root alias reuses provisional records while reporting the alias root and paths.
        const aliasParent = yield* tempDir;
        const aliasDir = path.join(aliasParent, "alias-root");
        yield* fs.symlink(dir, aliasDir);
        const aliasCache = reloadCache(firstCache);
        yield* readAntigravityUsageFromCache([dir], 0, aliasCache);
        const { result: aliasExact, resolutions: aliasResolutions } = yield* countResolutions(
          readAntigravityUsage(aliasDir, 0, aliasCache),
        );
        assert.strictEqual(aliasResolutions, 0);
        assert.strictEqual(aliasCache.provisional, undefined);
        assert.deepStrictEqual(aliasExact.files, (yield* readAntigravityUsage(aliasDir, 0)).files);

        // Creating or removing an empty configured root updates cache.resolved.existingDirs on hit.
        const emptyRoot = path.join(dir, "extra-root");
        const missingExtra = yield* readAntigravityUsage([dir, emptyRoot], 0, reloadedCache);
        assert.deepStrictEqual([...missingExtra.existingDirs], [dir]);
        yield* fs.makeDirectory(emptyRoot);
        const withExtra = yield* readAntigravityUsage([dir, emptyRoot], 0, reloadedCache);
        assert.deepStrictEqual([...withExtra.existingDirs], [dir, emptyRoot]);
        assert.deepStrictEqual([...(reloadedCache.resolved?.existingDirs ?? [])], [dir, emptyRoot]);
        const cachedWithExtra = yield* readAntigravityUsageFromCache(
          [dir, emptyRoot],
          0,
          reloadedCache,
        );
        assert.deepStrictEqual([...cachedWithExtra.existingDirs], [dir, emptyRoot]);

        // Corrupting a previously cached database evicts its stale entry from cache.databases.
        yield* fs.writeFileString(path.join(dir, "cached-session.db"), "corrupted");
        const afterCorrupt = yield* readAntigravityUsage([dir, emptyRoot], 0, reloadedCache);
        assert.include(afterCorrupt.errors, path.join(dir, "cached-session.db"));
        assert.isFalse(reloadedCache.databases.has(path.join(dir, "cached-session.db")));

        // A database removed past retention between the provisional and exact reads forces a fresh resolution.
        const removedCache = reloadCache(reloadedCache);
        yield* readAntigravityUsageFromCache([dir, emptyRoot], 0, removedCache);
        yield* fs.remove(path.join(nestedDir, "nested.db"));
        const afterRemoval = yield* countResolutions(
          readAntigravityUsage(
            [dir, emptyRoot],
            1780400000000,
            removedCache,
            Number.MAX_SAFE_INTEGER,
          ),
        );
        assert.strictEqual(afterRemoval.resolutions, 1);
        assert.deepStrictEqual(
          afterRemoval.result.files,
          (yield* readAntigravityUsage([dir, emptyRoot], 1780400000000)).files,
        );
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "streams metadata in bounded turns with oversized blobs, nulls, reversed idx and mid-scan interruption",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const dir = yield* tempDir;
        const padding = protoBytes(2, Array(200 * 1024).fill(7));
        const usage = (key: string, tokens: number) =>
          protoBytes(4, [...protoNumber(2, tokens), ...protoText(11, key)]);
        const generation = (idx: number, key: string, large: boolean) =>
          new Uint8Array([...protoBytes(1, usage(key, 1000 + idx)), ...(large ? padding : [])]);
        const step = (idx: number, large: boolean) =>
          new Uint8Array([
            ...protoBytes(9, [...protoNumber(2, 10 + idx), ...protoText(11, `s-${idx}`)]),
            ...(large ? padding : []),
          ]);
        yield* seedDatabase(path.join(dir, "large.db"), (db) =>
          Effect.gen(function* () {
            yield* db.exec("PRAGMA journal_mode=WAL");
            yield* createTables(db);
            // Reverse insertion order with two consecutive oversized blobs.
            for (const [position, idx] of Array.from(
              { length: 500 },
              (_, i) => 499 - i,
            ).entries()) {
              yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
                idx,
                generation(idx, `g-${idx}`, position === 40 || position === 41),
              ]);
            }
            for (let idx = 0; idx < 20; idx += 1) {
              yield* db.run("INSERT INTO steps VALUES (?, ?)", [
                idx === 8 ? null : idx,
                idx >= 5 && idx <= 12 ? null : step(idx, idx === 15 || idx === 16),
              ]);
            }
            // Null steps still count toward the row limit even though they consume no blob bytes.
            yield* db.exec(`
              WITH RECURSIVE padding(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM padding WHERE i < 1800)
              INSERT INTO steps SELECT i+20, NULL FROM padding
            `);
          }),
        );
        // Interrupt mid-scan at the first yield and verify the scan stops cleanly without blocking subsequent reads.
        const yielded = yield* Deferred.make<void>();
        const interruptScheduler = new Scheduler.MixedScheduler("async", (task) => {
          Deferred.doneUnsafe(yielded, Effect.void);
          const timer = setImmediate(task);
          return () => clearImmediate(timer);
        });
        const fiber = yield* readAntigravityUsage(dir, 0).pipe(
          Effect.provideService(Scheduler.Scheduler, interruptScheduler),
          Effect.forkChild,
        );
        yield* Deferred.await(yielded);
        yield* Fiber.interrupt(fiber);
        assert.isTrue((yield* Fiber.await(fiber))._tag === "Failure");

        let turns = 0;
        const scheduler = new Scheduler.MixedScheduler("async", (task) => {
          turns += 1;
          const timer = setImmediate(task);
          return () => clearImmediate(timer);
        });
        const result = yield* readAntigravityUsage(dir, 0).pipe(
          Effect.provideService(Scheduler.Scheduler, scheduler),
        );
        assert.deepStrictEqual(result.errors, []);
        const steps = Array.from({ length: 20 }, (_, idx) => idx).filter(
          (idx) => idx < 5 || idx > 12,
        );
        const generations = Array.from({ length: 500 }, (_, idx) => `g-${idx}`);
        assert.deepStrictEqual(
          records(result).map((record) => record.dedupeKey),
          [
            ...steps.map((idx) => `antigravity:11:s-${idx}`),
            ...generations.map((key) => `antigravity:11:${key}`),
          ],
        );
        assert.strictEqual(records(result)[0]?.totals.uncachedInputTokens, 10);
        // Expect 24 yields. Removing either row cap loses seven, and yielding per row adds hundreds.
        assert.isAtLeast(turns, 22);
        assert.isBelow(turns, 32);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("an empty WAL left by the reader's own read-only open keeps the cache valid", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* tempDir;
      const file = path.join(dir, "wal-session.db");
      yield* seedDatabase(file, (db) =>
        Effect.gen(function* () {
          yield* db.exec("PRAGMA journal_mode=WAL");
          yield* createTables(db);
        }),
      );
      assert.isFalse(yield* fs.exists(`${file}-wal`));

      const cache = makeAntigravityUsageCache();
      yield* readAntigravityUsage(dir, 0, cache);
      assert.strictEqual((yield* fs.stat(`${file}-wal`)).size, 0n);

      cache.dirty = false;
      yield* readAntigravityUsage(dir, 0, cache);
      assert.isFalse(cache.dirty);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps a deleted database's cached usage in later reads", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* tempDir;
      const file = path.join(dir, "deleted-session.db");
      const stamp = protoNumber(1, 1780000000);
      const usage = [...protoNumber(2, 100), ...protoNumber(3, 40), ...protoText(11, "response-1")];
      const generation = protoBytes(1, [
        ...protoBytes(4, usage),
        ...protoText(19, "Gemini 3 Pro"),
        ...protoBytes(9, protoBytes(4, stamp)),
      ]);
      yield* seedDatabase(file, (db) =>
        Effect.gen(function* () {
          yield* createTables(db);
          yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [0, new Uint8Array(generation)]);
        }),
      );

      const cache = makeAntigravityUsageCache();
      const before = records(yield* readAntigravityUsage(dir, 0, cache));
      assert.strictEqual(before.length, 1);

      yield* fs.remove(file);
      const after = yield* readAntigravityUsage(dir, 0, cache);
      assert.deepStrictEqual(after.errors, []);
      assert.deepStrictEqual(records(after), before);
      const reloaded = makeAntigravityUsageCache();
      for (const [canonical, entry] of decodeAntigravityUsageCache(
        JSON.parse(encodeAntigravityUsageCache(cache)),
      )) {
        reloaded.databases.set(canonical, entry);
      }
      const canonicalDir = yield* fs.realPath(dir);
      assert.deepStrictEqual(
        records(yield* readAntigravityUsageFromCache([canonicalDir], 0, reloaded)),
        before,
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "learns digitless gemini-helium variants without poisoning shared numeric IDs and maps unnamed 1556/1559/1562 steps",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const dir = yield* tempDir;
        const dbPath = path.join(dir, "helium-1562.db");
        yield* seedDatabase(dbPath, (db) =>
          Effect.gen(function* () {
            yield* createTables(db);
            for (const [idx, name] of ["gemini-helium-tiered-xhigh", "gemini-4-helium"].entries()) {
              yield* db.run("INSERT INTO gen_metadata VALUES (?, ?)", [
                idx,
                new Uint8Array(
                  protoBytes(1, [
                    ...protoText(19, name),
                    ...protoNumber(3, 1562),
                    ...protoBytes(4, [
                      ...protoNumber(2, 100),
                      ...protoNumber(3, 25),
                      ...protoText(11, `helium-${idx}`),
                    ]),
                  ]),
                ),
              ]);
            }
            for (const [idx, modelId] of [
              [0, 1556],
              [1, 1559],
              [2, 1562],
            ] as const) {
              yield* db.run("INSERT INTO steps VALUES (?, ?)", [
                idx,
                new Uint8Array(
                  protoBytes(9, [
                    ...protoNumber(1, modelId),
                    ...protoNumber(2, 50),
                    ...protoNumber(3, 10),
                    ...protoText(11, `unnamed-${modelId}`),
                  ]),
                ),
              ]);
            }
          }),
        );

        const cache = makeAntigravityUsageCache();
        const result = yield* readAntigravityUsage(dir, 0, cache);
        assert.deepStrictEqual(result.errors, []);

        const byKey = new Map(
          records(result).map((record) => [
            record.dedupeKey,
            { model: record.model, rateModel: record.rateModel },
          ]),
        );
        assert.deepStrictEqual(byKey.get("antigravity:11:helium-0"), {
          model: "gemini-helium-tiered-xhigh",
          rateModel: "gemini-helium",
        });
        assert.deepStrictEqual(byKey.get("antigravity:11:helium-1"), {
          model: "gemini-4-helium",
          rateModel: "gemini-helium",
        });
        assert.deepStrictEqual(byKey.get("antigravity:11:unnamed-1556"), {
          model: "gemini-helium",
          rateModel: undefined,
        });
        assert.deepStrictEqual(byKey.get("antigravity:11:unnamed-1559"), {
          model: "gemini-helium",
          rateModel: undefined,
        });
        assert.strictEqual(byKey.get("antigravity:11:unnamed-1562")?.model, "gemini-4-helium");
        assert.strictEqual(byKey.get("antigravity:11:unnamed-1562")?.rateModel, "gemini-helium");

        const cachedModels = [...cache.databases.values()][0]?.data?.models;
        assert.strictEqual(cachedModels?.get(1562), "gemini-4-helium");

        const rates = parseRateTable({
          "vertex_ai/gemini-helium": {
            input_cost_per_token: 1.5e-6,
            output_cost_per_token: 7.5e-6,
            cache_read_input_token_cost: 7.5e-8,
          },
        });
        for (const record of records(result)) {
          const priced = priceUsageWithCacheSavings(rates, record);
          assert.strictEqual(priced.costSource, "modelPriced", record.model);
          assert.isAbove(priced.costUsd, 0, record.model);
        }
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
