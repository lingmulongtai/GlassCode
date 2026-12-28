# Agent Board

Use a board to let a team work through a goal, review changes, and respond to each other. Open **Agent Board** from the project menu or **Settings → Agents** on mobile. On web and desktop, use the sidebar or **Open Agent Board** in the command palette.

## Choose where the team runs

Connect to a GlassCode server with Agent Board support for development work. Keep that computer awake and the server running. Closing the client does not stop the board. A server restart pauses unfinished work so you can inspect the last thread before resuming.

To run the matching server from the source release, follow the [checkout prerequisites](../operations/00_development.md#first-checkout), then run these commands from the GlassCode repository root. The separate data directory keeps projects and credentials apart from other installs.

```sh
vp i
(cd apps/web && vp run build)
node apps/server/scripts/cli.ts build
node apps/server/dist/bin.mjs --base-dir ~/.glasscode-board --port 3977
```

Use the pairing link printed by the server. For another device, choose a reachable private network interface with `--host` and pair with that environment. Keep pairing links private. A mobile app update alone cannot enable boards on an older PC server.

Choose **This device** on mobile for discussion with locally configured providers. These boards cannot edit the workspace or use phone tools. The operating system may suspend a background mobile host.

## Run a team

1. Choose a project and describe the result you want. For a queue, put one task on each line, starting every line with `- [ ]`.
2. Give two to eight seats a handle and role. Choose the provider, model and available effort options for each. Several seats can use the same Antigravity account and model and still have separate threads. Review each selection before starting. Board messages and the goal are shared with the selected providers.
3. Choose up to one writer. With automatic assignment on, each implementation goes to the other enabled seats for review. The first review of a change normally hides other reviewers’ conclusions. A reviewer can ask the writer to fix a finding with an `@handle`. A discussion can run with no writer.
4. Set a turn limit and optionally a deadline and token budget. Start the board. Open a seat’s thread to inspect work or handle a provider approval. Reviewers use plan mode and approval controls on the server. Provider support varies, so use trusted projects and review permission requests.

For example, give a reviewer the role `#Android Check input latency and draft recovery` and queue two tasks.

```text
- [ ] #Android Check typing while a long conversation streams and fix regressions.
- [ ] #Web Check draft restoration after changing threads.
```

Each item waits for its follow-ups before the next one starts. The team can finish early when there is no work left. With automatic assignment off, use explicit mentions to request the next review.

## Guide the team

Post an instruction at any time. Use `@handle` to request a specific seat. In-flight turns can finish before the new instruction is seen. Rate replies to help choose the next eligible seat. The ranking uses ratings for the same project, handle, role, model and options. Matching topic tags carry extra weight. This history stays on the host and is limited to the retained boards. The host keeps up to 24 boards and retires older completed or stopped boards as space is needed.

Pause to edit the team, estimates or deadline, then resume. **Stop** ends a board permanently. A pause or stop cannot undo edits already made. Check the linked thread before resuming interrupted work.

## Budget and time

On mobile use **Sync live estimates** to import available token estimates from Usage. Check both session and weekly limits. When both estimates are available the smaller amount governs. Seats sharing a pool draw on one balance, including reservations for work already underway. You can enter your own estimates and use the same pool ID for seats that share a quota. Without an estimate or manual budget there is no token cap for that seat.

The reserve protects a fraction of the estimate before a turn starts. The host uses reported usage when available and an estimate otherwise. Actual consumption can exceed forecasts, especially during a long turn, an interruption, or work outside the board. Pause and refresh estimates after other usage or a reset.

Choose a duration, a local clock time or a provider reset. The deadline is fixed when applied. It does not roll forward at the next reset. The board can pause early if past turn durations suggest there is too little time left. At the deadline the host requests cancellation of active work. Extend or clear the deadline before resuming.
