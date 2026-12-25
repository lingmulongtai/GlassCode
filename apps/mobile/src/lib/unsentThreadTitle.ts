import { threadTitleTextFromPrompt } from "@t3tools/client-runtime/operations";
import { splitsSurrogatePair } from "@t3tools/shared/assistantCitations";
import { graphemeCutIndex, trimCutPrefix } from "@t3tools/shared/String";
import { mSource, msg, part, plural } from "gt-react-native";

import type { MessageResolver } from "../i18n/messages";

export function deriveThreadTitleFromPrompt(
  value: string,
  resolve: MessageResolver = mSource,
): string {
  const title = threadTitleTextFromPrompt(value, resolve) || resolve(msg("New thread"));
  if (title.length <= 72) return title;
  const characters = Array.from(title.slice(0, 71));
  const cut = Array.from(title.slice(0, splitsSurrogatePair(title, 69) ? 68 : 69)).length;
  const end = graphemeCutIndex(characters, cut);
  return `${trimCutPrefix(characters.slice(0, end).join(""), characters[end] ?? "")}...`;
}

/** Titles a new task the server has not created yet; one with only attachments shows their count. */
export function deriveUnsentThreadTitle(
  input: { readonly text: string; readonly attachments: ReadonlyArray<unknown> },
  resolve: MessageResolver = mSource,
): string {
  if (input.text.trim().length > 0 || input.attachments.length === 0) {
    return deriveThreadTitleFromPrompt(input.text, resolve);
  }
  return resolve(
    msg`${plural(
      { count: input.attachments.length },
      {
        one: part`${{ count: input.attachments.length }} attachment`,
        other: part`${{ count: input.attachments.length }} attachments`,
      },
    )}`,
  );
}
