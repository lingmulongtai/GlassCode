import { msg } from "gt-react-native";

const LATE_NIGHT_GREETINGS: ReadonlyArray<string> = [
  msg("Up late?"),
  msg("The night shift begins."),
  msg("Sleep is a feature request."),
  msg("Just one more prompt?"),
  msg("The moon is online too."),
  msg("Tomorrow's you says hi."),
];

const EARLY_MORNING_GREETINGS: ReadonlyArray<string> = [
  msg("You're up early."),
  msg("Early bird or all-nighter?"),
  msg("The birds are still booting."),
  msg("Good morning, quiet world."),
];

const MORNING_GREETINGS: ReadonlyArray<string> = [
  msg("Good morning."),
  msg("Coffee first, then chat?"),
  msg("What's on your mind this morning?"),
  msg("Fresh day, zero bugs. So far."),
  msg("Morning! Brain at 40%…"),
];

const MIDDAY_GREETINGS: ReadonlyArray<string> = [
  msg("Lunch first, or a quick chat?"),
  msg("Halfway through the day."),
  msg("Hello there."),
  msg("What are you curious about?"),
  msg("Thinking burns calories. Probably."),
];

const AFTERNOON_GREETINGS: ReadonlyArray<string> = [
  msg("What's on your mind?"),
  msg("Fighting the 3 p.m. slump?"),
  msg("Half-baked idea? Perfect."),
  msg("Let's look productive."),
  msg("How can I help this afternoon?"),
];

const EVENING_GREETINGS: ReadonlyArray<string> = [
  msg("Good evening."),
  msg("How was your day?"),
  msg("Dinner can wait two minutes."),
  msg("One last thing today?"),
  msg("Off the clock, still curious?"),
];

const NIGHT_GREETINGS: ReadonlyArray<string> = [
  msg("Winding down or just starting?"),
  msg("Ideas get bolder after nine."),
  msg("What's keeping you up?"),
  msg("Bedtime is a suggestion."),
  msg("A little chat before bed?"),
];

export function newChatGreetingBucket(hour: number): ReadonlyArray<string> {
  const normalized = ((Math.floor(hour) % 24) + 24) % 24;
  if (normalized <= 4) return LATE_NIGHT_GREETINGS;
  if (normalized <= 6) return EARLY_MORNING_GREETINGS;
  if (normalized <= 10) return MORNING_GREETINGS;
  if (normalized <= 13) return MIDDAY_GREETINGS;
  if (normalized <= 16) return AFTERNOON_GREETINGS;
  if (normalized <= 20) return EVENING_GREETINGS;
  return NIGHT_GREETINGS;
}

let lastGreeting: string | null = null;
const greetingByDraftId = new Map<string, string>();

export function newChatGreeting(hour: number, random: () => number = Math.random): string {
  const bucket = newChatGreetingBucket(hour);
  const candidates =
    lastGreeting !== null && bucket.length > 1
      ? bucket.filter((line) => line !== lastGreeting)
      : bucket;
  const raw = random();
  const clamped = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 0.999999999) : 0;
  const picked = candidates[Math.floor(clamped * candidates.length)] ?? bucket[0]!;
  lastGreeting = picked;
  return picked;
}

export function pickNewChatGreeting(
  draftId: string,
  now: Date = new Date(),
  random: () => number = Math.random,
): string {
  const existing = greetingByDraftId.get(draftId);
  if (existing !== undefined) return existing;
  const picked = newChatGreeting(now.getHours(), random);
  if (greetingByDraftId.size >= 32) {
    const oldest = greetingByDraftId.keys().next().value;
    if (oldest !== undefined) greetingByDraftId.delete(oldest);
  }
  greetingByDraftId.set(draftId, picked);
  return picked;
}

export function resetNewChatGreetingHistory(): void {
  lastGreeting = null;
  greetingByDraftId.clear();
}
