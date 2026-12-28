import { currentBoardGoal } from "@t3tools/shared/agentBoard";
import type { BoardState } from "@t3tools/contracts/agentBoard";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { formatTokens } from "@t3tools/shared/usageFormat";
import { T, useGT, useLocale, useMessages, Var } from "gt-react";
import {
  AlertCircleIcon,
  AtSignIcon,
  ClockIcon,
  ExternalLinkIcon,
  PauseIcon,
  PlayIcon,
  SendIcon,
  SquareIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
  UserIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { usePrimarySettings } from "../../hooks/useSettings";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { textDirection } from "../../textDirection";
import { formatShortTimestamp, formatUpcomingTimestamp } from "../../timestampFormat";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { AgentBoardAvatar } from "./AgentBoardAvatar";
import {
  countAgentTurns,
  formatCountdownMs,
  formatSeatModelSummary,
  segmentPostMentions,
} from "./agentBoard.logic";

function statusBadgeVariant(
  status: BoardState["status"],
): "info" | "warning" | "secondary" | "success" | "error" {
  switch (status) {
    case "running":
      return "info";
    case "paused":
      return "warning";
    case "done":
      return "success";
    case "failed":
      return "error";
    case "stopped":
      return "secondary";
  }
}

export function AgentBoardThreadPanel({
  board,
  environmentLabel,
  projectName,
  entries,
  nowMs,
  canManage,
  pending,
  onPause,
  onResume,
  onStop,
  onPost,
  onRate,
  onInspectSeat,
  onOpenThread,
  onOpenPlanner,
}: {
  readonly board: BoardState;
  readonly environmentLabel: string;
  readonly projectName: string;
  readonly entries: readonly ProviderInstanceEntry[];
  readonly nowMs: number;
  readonly canManage: boolean;
  readonly pending: boolean;
  readonly onPause: () => void;
  readonly onResume: () => void;
  readonly onStop: () => void;
  readonly onPost: (text: string) => Promise<boolean>;
  readonly onRate: (postId: string, rating: boolean | null) => void;
  readonly onInspectSeat: (seatId: string) => void;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly onOpenPlanner: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const [interjection, setInterjection] = useState("");
  const [mentionPickerOpen, setMentionPickerOpen] = useState(false);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  const seatIndexById = new Map(board.config.seats.map((seat, index) => [seat.id, index] as const));
  const seatHandles = board.config.seats.map((seat) => seat.id);
  const enabledSeats = board.config.seats.filter((seat) => seat.enabled);
  const agentTurns = countAgentTurns(board.posts);
  const hasDeadline = board.config.deadline > 0;
  const deadlineExpired = hasDeadline && board.config.deadline <= nowMs;
  const turnLimitReached = agentTurns >= board.config.maxTurns;
  const canResume =
    canManage &&
    board.status !== "running" &&
    board.status !== "stopped" &&
    !deadlineExpired &&
    !turnLimitReached;
  const canPost = canManage && board.status !== "stopped" && board.posts.length < 150;

  const statusLabel = (() => {
    switch (board.status) {
      case "running":
        return gt`Running`;
      case "paused":
        return gt`Paused`;
      case "stopped":
        return gt`Stopped`;
      case "done":
        return gt`Done`;
      case "failed":
        return gt`Failed`;
    }
  })();

  const submitInterjection = async () => {
    const trimmed = interjection.trim();
    if (!trimmed || !canPost || pending) return;
    const ok = await onPost(trimmed);
    if (ok) {
      setInterjection("");
      setMentionPickerOpen(false);
    }
  };

  const insertMention = (handle: string) => {
    setInterjection((current) => {
      const separator = current.length === 0 || /\s$/.test(current) ? "" : " ";
      return `${current}${separator}@${handle} `;
    });
    setMentionPickerOpen(false);
    composerRef.current?.focus();
  };

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-border/70 bg-card p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span className="truncate" dir={textDirection(projectName)}>
              {projectName}
            </span>
            <span aria-hidden>·</span>
            <span className="truncate" dir={textDirection(environmentLabel)}>
              {environmentLabel}
            </span>
          </div>
          <Badge variant={statusBadgeVariant(board.status)} size="sm">
            {statusLabel}
          </Badge>
        </div>

        <h2
          className="mt-2 text-base font-semibold tracking-tight text-foreground"
          dir={textDirection(board.config.goal)}
        >
          {currentBoardGoal(board)}
        </h2>

        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
          {board.config.seats.map((seat, index) => {
            const isActive = board.active === seat.id;
            const hasReplied = board.posts.some((post) => post.author === seat.id);
            const isQueued = board.queue.includes(seat.id);
            const summary = formatSeatModelSummary(seat.modelSelection, entries);
            const mark = isActive ? "active" : seat.writer ? "writer" : hasReplied ? "done" : null;
            return (
              <button
                key={seat.id}
                type="button"
                onClick={() => onInspectSeat(seat.id)}
                className="flex min-w-0 cursor-pointer items-center gap-2.5 rounded-lg border border-border/60 bg-background/70 p-2 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <AgentBoardAvatar
                  index={index}
                  size="md"
                  mark={mark}
                  live={isActive}
                  dimmed={!seat.enabled}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1">
                    <span
                      className="truncate font-mono text-xs font-semibold text-foreground"
                      dir="ltr"
                    >
                      @{seat.id}
                    </span>
                    {isActive ? (
                      <Badge variant="info" size="sm">
                        <T>Active</T>
                      </Badge>
                    ) : isQueued ? (
                      <Badge variant="outline" size="sm">
                        <T>Queued</T>
                      </Badge>
                    ) : null}
                  </div>
                  <p className="truncate text-xs text-muted-foreground">
                    {summary.modelLabel || summary.providerLabel}
                    {summary.effortLabel ? ` · ${summary.effortLabel}` : ""}
                  </p>
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
            <span>
              <T>
                <Var>{agentTurns}</Var> / <Var>{board.config.maxTurns}</Var> turns
              </T>
            </span>
            {hasDeadline ? (
              <span className="inline-flex items-center gap-1">
                <ClockIcon className="size-3.5" />
                {deadlineExpired ? (
                  <span className="text-warning-foreground">
                    <T>Deadline reached</T>
                  </span>
                ) : (
                  <T>
                    <Var>{formatCountdownMs(board.config.deadline - nowMs)}</Var> left (
                    <Var>
                      {formatUpcomingTimestamp(
                        new Date(board.config.deadline).toISOString(),
                        timestampFormat,
                        nowMs,
                        undefined,
                        m,
                      )}
                    </Var>
                    )
                  </T>
                )}
              </span>
            ) : null}
            {board.activeThreadId ? (
              <Button
                size="xs"
                variant="outline"
                onClick={() => onOpenThread(board.activeThreadId!)}
              >
                <ExternalLinkIcon />
                <T>Active thread</T>
              </Button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {board.status === "running" ? (
              <Button
                size="sm"
                variant="outline"
                disabled={!canManage || pending}
                onClick={onPause}
              >
                <PauseIcon />
                <T>Pause</T>
              </Button>
            ) : null}
            {board.status !== "running" && board.status !== "stopped" ? (
              deadlineExpired ? (
                <Button size="sm" variant="outline" onClick={onOpenPlanner}>
                  <ClockIcon />
                  <T>Extend deadline</T>
                </Button>
              ) : (
                <Button size="sm" disabled={!canResume || pending} onClick={onResume}>
                  <PlayIcon />
                  <T>Resume</T>
                </Button>
              )
            ) : null}
            {board.status !== "stopped" && board.status !== "done" ? (
              <Button
                size="sm"
                variant="destructive-outline"
                disabled={!canManage || pending}
                onClick={onStop}
              >
                <SquareIcon />
                <T>Stop</T>
              </Button>
            ) : null}
          </div>
        </div>

        {board.reason ? (
          <div className="mt-3">
            <Alert variant={board.status === "failed" ? "error" : "warning"}>
              <AlertCircleIcon />
              <AlertTitle>{statusLabel}</AlertTitle>
              <AlertDescription>{board.reason}</AlertDescription>
            </Alert>
          </div>
        ) : null}
      </section>

      <section className="space-y-3 rounded-xl border border-border/70 bg-card/60 p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-foreground">
            <T>Board feed</T>
          </h3>
          {board.queue.length > 0 ? (
            <span className="truncate font-mono text-xs text-muted-foreground" dir="ltr">
              {gt`Next: ${{ queue: board.queue.map((id) => `@${id}`).join(", ") }}`}
            </span>
          ) : null}
        </div>

        {board.posts.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border/70 p-6 text-center text-sm text-muted-foreground">
            {board.status === "running" ? (
              <T>Waiting for the first seat to report back…</T>
            ) : (
              <T>No posts yet. Resume the board or send an interjection below.</T>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {board.posts.map((post) => {
              const isUser = post.author === "user";
              const seatIndex = seatIndexById.get(post.author) ?? 0;
              const modelSummary = post.modelSelection
                ? formatSeatModelSummary(post.modelSelection, entries)
                : null;
              const segments = segmentPostMentions(post.text, seatHandles);

              return (
                <article
                  key={post.id}
                  data-board-post={post.id}
                  className={
                    isUser
                      ? "rounded-lg border border-primary/30 bg-primary/5 p-3.5"
                      : "rounded-lg border border-border/60 bg-background/75 p-3.5"
                  }
                >
                  <div className="flex items-start gap-3">
                    {isUser ? (
                      <span
                        aria-hidden
                        className="inline-grid size-9 shrink-0 place-content-center rounded-xl border border-primary/30 bg-primary/10 text-primary"
                      >
                        <UserIcon className="size-4" />
                      </span>
                    ) : (
                      <AgentBoardAvatar index={seatIndex} size="md" />
                    )}

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className="font-mono text-xs font-semibold text-foreground"
                            dir="ltr"
                          >
                            {isUser ? gt`You` : `@${post.author}`}
                          </span>
                          {modelSummary?.fullLabel ? (
                            <span className="text-xs text-muted-foreground">
                              {modelSummary.fullLabel}
                            </span>
                          ) : null}
                          {post.tokens ? (
                            <Badge variant="outline" size="sm">
                              <span className="tabular-nums">
                                {formatTokens(post.tokens, locale)} tok
                              </span>
                            </Badge>
                          ) : null}
                          {post.durationMs ? (
                            <span className="text-xs text-muted-foreground tabular-nums">
                              {formatCountdownMs(post.durationMs)}
                            </span>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {formatShortTimestamp(new Date(post.at).toISOString(), timestampFormat)}
                          </span>
                          {post.threadId ? (
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => onOpenThread(post.threadId!)}
                            >
                              <ExternalLinkIcon />
                              <T>Thread</T>
                            </Button>
                          ) : null}
                        </div>
                      </div>

                      <p
                        className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground/95"
                        dir={textDirection(post.text)}
                      >
                        {segments.map((segment) =>
                          segment.kind === "mention" ? (
                            <span
                              key={segment.start}
                              className="font-mono font-semibold text-primary"
                              dir="ltr"
                            >
                              {segment.value}
                            </span>
                          ) : (
                            <span key={segment.start}>{segment.value}</span>
                          ),
                        )}
                      </p>

                      {!isUser ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          {post.role ? (
                            <span
                              className="max-w-md truncate text-xs text-muted-foreground"
                              dir={textDirection(post.role)}
                            >
                              {post.role}
                            </span>
                          ) : (
                            <span />
                          )}
                          <div className="flex items-center gap-1">
                            <Button
                              size="xs"
                              variant={post.rating === true ? "secondary" : "ghost-muted"}
                              disabled={!canManage || pending}
                              aria-pressed={post.rating === true}
                              aria-label={gt`Mark reply from @${{ handle: post.author }} helpful`}
                              onClick={() => onRate(post.id, post.rating === true ? null : true)}
                            >
                              <ThumbsUpIcon />
                              <T>Helpful</T>
                            </Button>
                            <Button
                              size="xs"
                              variant={post.rating === false ? "secondary" : "ghost-muted"}
                              disabled={!canManage || pending}
                              aria-pressed={post.rating === false}
                              aria-label={gt`Mark reply from @${{ handle: post.author }} not helpful`}
                              onClick={() => onRate(post.id, post.rating === false ? null : false)}
                            >
                              <ThumbsDownIcon />
                              <T>Not helpful</T>
                            </Button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {board.status !== "stopped" ? (
          <div className="space-y-2 border-t border-border/60 pt-3">
            {mentionPickerOpen && enabledSeats.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {enabledSeats.map((seat) => (
                  <Button
                    key={seat.id}
                    size="xs"
                    variant="outline"
                    onClick={() => insertMention(seat.id)}
                  >
                    <span className="font-mono" dir="ltr">
                      @{seat.id}
                    </span>
                  </Button>
                ))}
              </div>
            ) : null}
            <div className="flex items-end gap-2">
              <Button
                size="icon-sm"
                variant={mentionPickerOpen ? "secondary" : "outline"}
                disabled={!canPost}
                aria-label={gt`Mention a seat`}
                onClick={() => setMentionPickerOpen((open) => !open)}
              >
                <AtSignIcon />
              </Button>
              <div className="min-w-0 flex-1">
                <Textarea
                  ref={composerRef}
                  size="sm"
                  rows={2}
                  disabled={!canPost || pending}
                  maxLength={12_000}
                  placeholder={
                    board.status === "done"
                      ? gt`Interject to reopen the board (use @handle to address a seat)…`
                      : gt`Interject with guidance or @handle to route the next turn…`
                  }
                  value={interjection}
                  onChange={(event) => setInterjection(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (
                      (event.metaKey || event.ctrlKey) &&
                      event.key === "Enter" &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault();
                      void submitInterjection();
                    }
                  }}
                />
              </div>
              <Button
                size="sm"
                disabled={!canPost || pending || !interjection.trim()}
                onClick={() => void submitInterjection()}
              >
                <SendIcon />
                <T>Send</T>
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {board.status === "done" ? (
                <T>Posting an interjection resumes this board. Press Cmd/Ctrl+Enter to send.</T>
              ) : (
                <T>
                  Mention @handle to route directly to specific seats. Press Cmd/Ctrl+Enter to send.
                </T>
              )}
            </p>
          </div>
        ) : null}
      </section>
    </div>
  );
}
