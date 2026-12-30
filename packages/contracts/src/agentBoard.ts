import * as Schema from "effect/Schema";
import {
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { RuntimeMode } from "./providerPolicy.ts";

const Handle = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{1,40}$/));
const Id = TrimmedNonEmptyString.check(Schema.isMaxLength(128));
const Text = TrimmedNonEmptyString.check(Schema.isMaxLength(12000));
export const BoardSeat = Schema.Struct({
  id: Handle,
  role: TrimmedNonEmptyString.check(Schema.isMaxLength(1000)),
  modelSelection: ModelSelection,
  writer: Schema.Boolean,
  enabled: Schema.Boolean,
});
export type BoardSeat = typeof BoardSeat.Type;
export const BoardBudget = Schema.Struct({
  seatId: Handle,
  pool: TrimmedNonEmptyString.check(Schema.isMaxLength(512)),
  remainingTokens: NonNegativeInt,
  estimate: PositiveInt,
  measuredAt: Schema.optionalKey(NonNegativeInt),
});
export type BoardBudget = typeof BoardBudget.Type;
export const BoardConfig = Schema.Struct({
  projectId: ProjectId,
  sourceThreadId: Schema.optionalKey(ThreadId),
  goal: Text,
  seats: Schema.Array(BoardSeat).check(Schema.isMinLength(2), Schema.isMaxLength(8)),
  budgets: Schema.Array(BoardBudget).check(Schema.isMaxLength(8)),
  deadline: NonNegativeInt,
  maxTurns: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 100 })),
  reservePercent: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 90 })),
  autoAssign: Schema.Boolean,
  runtimeMode: Schema.optionalKey(RuntimeMode),
  createdAt: Schema.optionalKey(NonNegativeInt),
});
export type BoardConfig = typeof BoardConfig.Type;
export const BoardPost = Schema.Struct({
  id: Id,
  author: Handle,
  text: Text,
  at: NonNegativeInt,
  threadId: Schema.optionalKey(ThreadId),
  modelSelection: Schema.optionalKey(ModelSelection),
  tokens: Schema.optionalKey(NonNegativeInt),
  durationMs: Schema.optionalKey(NonNegativeInt),
  role: Schema.optionalKey(Schema.String),
  pool: Schema.optionalKey(Schema.String),
  estimated: Schema.optionalKey(Schema.Boolean),
  itemIndex: Schema.optionalKey(NonNegativeInt),
  seenPosts: Schema.optionalKey(NonNegativeInt),
  rating: Schema.optionalKey(Schema.Boolean),
});
export type BoardPost = typeof BoardPost.Type;
export const BoardState = Schema.Struct({
  id: Id,
  config: BoardConfig,
  posts: Schema.Array(BoardPost),
  status: Schema.Literals(["running", "paused", "stopped", "done", "failed"]),
  reason: Schema.String,
  queue: Schema.Array(Handle),
  active: Schema.NullOr(Handle),
  itemIndex: Schema.optionalKey(NonNegativeInt),
  activeThreadId: Schema.optionalKey(ThreadId),
  activeThreadSeat: Schema.optionalKey(Handle),
  activeSeenPosts: Schema.optionalKey(NonNegativeInt),
  activeEstimate: Schema.optionalKey(NonNegativeInt),
  updatedAt: NonNegativeInt,
});
export type BoardState = typeof BoardState.Type;
export const BoardAction = Schema.Union([
  Schema.Struct({ type: Schema.Literal("list") }),
  Schema.Struct({ type: Schema.Literal("start"), id: Id, config: BoardConfig }),
  Schema.Struct({ type: Schema.Literal("pause"), id: Id }),
  Schema.Struct({ type: Schema.Literal("resume"), id: Id }),
  Schema.Struct({ type: Schema.Literal("stop"), id: Id }),
  Schema.Struct({ type: Schema.Literal("post"), id: Id, text: Text }),
  Schema.Struct({
    type: Schema.Literal("rate"),
    id: Id,
    postId: Id,
    rating: Schema.NullOr(Schema.Boolean),
  }),
  Schema.Struct({ type: Schema.Literal("configure"), id: Id, config: BoardConfig }),
]);
export type BoardAction = typeof BoardAction.Type;
export const BoardSnapshot = Schema.Struct({ boards: Schema.Array(BoardState) });
export type BoardSnapshot = typeof BoardSnapshot.Type;
export class BoardError extends Schema.TaggedError<BoardError>()("BoardError", {
  message: Schema.String,
}) {}
