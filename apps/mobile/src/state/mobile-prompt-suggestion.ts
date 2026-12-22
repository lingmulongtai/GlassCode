import type { OrchestrationV2PromptSuggestion, RunId } from "@t3tools/contracts";

export type MobilePromptSuggestion = {
  readonly runId: RunId;
  readonly source: "provider" | "review" | "sources" | "next";
  readonly text: string;
};

export function mobilePromptSuggestion(
  prediction: OrchestrationV2PromptSuggestion,
  latest: { readonly runId: RunId; readonly status: string } | null,
  items: ReadonlyArray<{ readonly item: { readonly runId: RunId | null; readonly type: string } }>,
  labels: Record<Exclude<MobilePromptSuggestion["source"], "provider">, string>,
): MobilePromptSuggestion | null {
  if (prediction) return { ...prediction, source: "provider" };
  if (latest?.status !== "completed") return null;
  const { runId } = latest;
  const action = items.findLast(
    ({ item }) =>
      item.runId === runId && (item.type === "file_change" || item.type === "web_search"),
  );
  const source = action?.item.type === "file_change" ? "review" : action ? "sources" : "next";
  return { runId, source, text: labels[source] };
}
