import { describe, expect, it, vi } from "vite-plus/test";
import { act, fakeTimers, render } from "../../../test/render";
import { COMPOSER_TYPING_IDLE_MS } from "./composerTypingGuard";
import { useComposerTypingGuard } from "./useComposerTypingGuard";

describe("useComposerTypingGuard", () => {
  it("avoids re-rendering on typing when no requests exist while still holding incoming requests", async () => {
    using _timers = fakeTimers();
    let renderCount = 0;
    let latest!: ReturnType<typeof useComposerTypingGuard>;

    function Harness({ scope, requestIds }: { scope: string; requestIds: readonly string[] }) {
      renderCount += 1;
      latest = useComposerTypingGuard(scope, requestIds);
      return null;
    }

    await using screen = await render(<Harness scope="thread-1" requestIds={[]} />);
    expect(renderCount).toBe(1);

    await act(async () => {
      latest.onFocus();
      latest.onDraftChange();
      latest.onDraftChange();
      latest.onDraftChange();
    });
    expect(renderCount).toBe(1);

    await screen.rerender(<Harness scope="thread-1" requestIds={["req-1"]} />);
    expect([...latest.heldRequestIds]).toEqual(["req-1"]);
    const rendersWhenHeld = renderCount;

    await act(async () => {
      vi.advanceTimersByTime(COMPOSER_TYPING_IDLE_MS - 100);
      latest.onDraftChange();
    });
    expect(renderCount).toBe(rendersWhenHeld);
    expect([...latest.heldRequestIds]).toEqual(["req-1"]);

    await act(async () => {
      vi.advanceTimersByTime(COMPOSER_TYPING_IDLE_MS);
    });
    expect([...latest.heldRequestIds]).toEqual([]);
  });
});
