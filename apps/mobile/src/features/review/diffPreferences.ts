export type DiffVisualStyle = "tint" | "bars";

const GIT_IGNORED_WHITESPACE = /[ \t\r\n]/g;

export interface DiffRowLike {
  readonly kind: string;
  readonly change?: "add" | "delete" | "context" | string;
  readonly changeKind?: "add" | "del" | "delete" | "context" | string;
  readonly content?: string;
}

function rowDiffChange(row: DiffRowLike): "add" | "delete" | "other" {
  const kind = row.change ?? row.changeKind;
  if (kind === "delete" || kind === "del") return "delete";
  if (kind === "add") return "add";
  return "other";
}

export function isDiffVisualStyle(value: unknown): value is DiffVisualStyle {
  return value === "tint" || value === "bars";
}

/**
 * Checks whether a paired run of deleted lines and added lines only differs in ASCII whitespace.
 */
export function isWhitespaceOnlyChangeRun(
  deletions: ReadonlyArray<string>,
  additions: ReadonlyArray<string>,
): boolean {
  if (deletions.length === 0 || additions.length === 0) return false;
  if (deletions.length !== additions.length) {
    const oldStripped = deletions.join("").replace(GIT_IGNORED_WHITESPACE, "");
    const newStripped = additions.join("").replace(GIT_IGNORED_WHITESPACE, "");
    return oldStripped.length > 0 && oldStripped === newStripped;
  }
  for (let index = 0; index < deletions.length; index += 1) {
    const oldStripped = deletions[index]!.replace(GIT_IGNORED_WHITESPACE, "");
    const newStripped = additions[index]!.replace(GIT_IGNORED_WHITESPACE, "");
    if (oldStripped !== newStripped) return false;
  }
  return true;
}

/**
 * Filters pure whitespace-only change runs out of a file's rendered diff rows when enabled.
 */
export function filterWhitespaceOnlyDiffRows<Row extends DiffRowLike>(
  rows: ReadonlyArray<Row>,
  ignoreWhitespace: boolean,
): { readonly rows: ReadonlyArray<Row>; readonly hiddenLines: number } {
  if (!ignoreWhitespace || rows.length === 0) {
    return { rows, hiddenLines: 0 };
  }
  const output: Row[] = [];
  let hiddenLines = 0;
  let index = 0;
  while (index < rows.length) {
    const row = rows[index]!;
    if (row.kind === "line" && rowDiffChange(row) === "delete") {
      const delStart = index;
      while (
        index < rows.length &&
        rows[index]!.kind === "line" &&
        rowDiffChange(rows[index]!) === "delete"
      ) {
        index += 1;
      }
      const addStart = index;
      while (
        index < rows.length &&
        rows[index]!.kind === "line" &&
        rowDiffChange(rows[index]!) === "add"
      ) {
        index += 1;
      }
      const deletions = rows.slice(delStart, addStart);
      const additions = rows.slice(addStart, index);
      if (
        isWhitespaceOnlyChangeRun(
          deletions.map((item) => item.content ?? ""),
          additions.map((item) => item.content ?? ""),
        )
      ) {
        hiddenLines += deletions.length + additions.length;
        continue;
      }
      for (const item of deletions) output.push(item);
      for (const item of additions) output.push(item);
      continue;
    }
    output.push(row);
    index += 1;
  }
  return { rows: output, hiddenLines };
}
