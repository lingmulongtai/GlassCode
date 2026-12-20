import { getMessages, mSource, type M } from "gt-react-native";

import { ensurePluralRulesLocaleData } from "./plural-rules-locale-data";

export type MessageResolver = M;

let activeMessages: M = mSource;

/** Syncs the cached imperative message resolver after `setLocale()` completes. */
export async function syncActiveMessages(locale?: string): Promise<void> {
  if (locale) ensurePluralRulesLocaleData(locale);
  try {
    activeMessages = await getMessages();
  } catch {
    activeMessages = mSource;
  }
}

/** Ensures plural rules for `locale` and refreshes the cached imperative resolver. */
export function setActiveLocale(locale: string): void {
  ensurePluralRulesLocaleData(locale);
  void syncActiveMessages();
}

/**
 * Resolves a `msg()` string or Msg in the current UI language, at call time. For code outside React
 * (alerts, stores, notifications). Components use `useMessages()` so they re-render on a switch.
 */
export const m: MessageResolver = ((message, variables) =>
  activeMessages(message, variables)) as MessageResolver;

/**
 * Keeps `msg()` text unresolved, for helpers whose result is cached past a language switch.
 * Only for helpers that pass a whole `msg()` string; display sites resolve the result.
 */
export const keepMarked: MessageResolver = ((message) => message) as MessageResolver;
