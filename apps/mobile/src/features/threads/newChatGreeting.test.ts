import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  newChatGreeting,
  newChatGreetingBucket,
  pickNewChatGreeting,
  resetNewChatGreetingHistory,
} from "./newChatGreeting";

describe("newChatGreeting", () => {
  beforeEach(() => {
    resetNewChatGreetingHistory();
  });

  it("maps every hour 0-23 to the expected time-of-day bucket", () => {
    const expectedFirstByHour: ReadonlyArray<readonly [number, string]> = [
      [0, "Up late?"],
      [4, "Up late?"],
      [5, "You're up early."],
      [6, "You're up early."],
      [7, "Good morning."],
      [10, "Good morning."],
      [11, "Lunch first, or a quick chat?"],
      [13, "Lunch first, or a quick chat?"],
      [14, "What's on your mind?"],
      [16, "What's on your mind?"],
      [17, "Good evening."],
      [20, "Good evening."],
      [21, "Winding down or just starting?"],
      [23, "Winding down or just starting?"],
    ];

    for (const [hour, first] of expectedFirstByHour) {
      expect(newChatGreetingBucket(hour)[0]).toBe(first);
    }
  });

  it("avoids repeating the same greeting twice in a row even with a constant random", () => {
    const first = newChatGreeting(8, () => 0);
    const second = newChatGreeting(8, () => 0);
    expect(first).toBe("Good morning.");
    expect(second).not.toBe(first);
    expect(newChatGreetingBucket(8)).toContain(second);
  });

  it("returns the same greeting across repeated calls for the same draft id and changes for a new draft", () => {
    const morning = new Date(2026, 5, 1, 9, 0, 0);
    const first = pickNewChatGreeting("draft-1", morning, () => 0);
    expect(pickNewChatGreeting("draft-1", morning, () => 0.99)).toBe(first);

    const nextDraft = pickNewChatGreeting("draft-2", morning, () => 0);
    expect(nextDraft).not.toBe(first);
  });
});
