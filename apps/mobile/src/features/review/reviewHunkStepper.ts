import { mSource, msg } from "gt-react-native";

export interface ReviewHunkTarget {
  readonly index: number;
  readonly total: number;
  readonly fileId: string;
  readonly filePath: string;
  readonly hunkHeader: string;
  readonly additions: number;
  readonly deletions: number;
  readonly rationale: string;
}

export interface ReviewDiffRowLike {
  readonly kind: string;
  readonly change?: string;
  readonly content?: string;
  readonly text?: string;
  readonly label?: string;
}

export interface ReviewDiffHunkLike {
  readonly header?: string;
  readonly hunkSpecs?: string;
  readonly lines?: ReadonlyArray<{
    readonly kind?: string;
    readonly type?: string;
    readonly text?: string;
    readonly content?: string;
  }>;
}

export interface ReviewDiffFileLike {
  readonly id: string;
  readonly path: string;
  readonly rows?: ReadonlyArray<ReviewDiffRowLike>;
  readonly hunks?: ReadonlyArray<ReviewDiffHunkLike | object>;
  readonly additions?: number;
  readonly deletions?: number;
}

function inferHunkRationale(
  filePath: string,
  addedTexts: readonly string[],
  removedTexts: readonly string[],
): string {
  const combinedAdded = addedTexts.join("\n");
  const baseName = filePath.split("/").pop() ?? filePath;
  if (addedTexts.length > 0 && removedTexts.length === 0) {
    if (/\b(?:it|test|describe)\s*\(/.test(combinedAdded)) {
      return mSource(msg`Adds unit test coverage in ${{ file: baseName }}`);
    }
    if (/\bimport\b/.test(combinedAdded) && addedTexts.length <= 4) {
      return mSource(msg`Wires new import dependency in ${{ file: baseName }}`);
    }
    if (/\bif\s*\([^)]*(?:null|undefined|!)/.test(combinedAdded)) {
      return mSource(msg`Adds defensive guard check in ${{ file: baseName }}`);
    }
    return mSource(msg`Adds +${{ count: addedTexts.length }} in ${{ file: baseName }}`);
  }
  if (removedTexts.length > 0 && addedTexts.length === 0) {
    return mSource(msg`Removes -${{ count: removedTexts.length }} in ${{ file: baseName }}`);
  }
  if (/\b(?:type|interface|Schema)\b/.test(combinedAdded)) {
    return mSource(msg`Updates types or schema contract in ${{ file: baseName }}`);
  }
  if (/\b(?:className|style|color|padding|margin)\b/.test(combinedAdded)) {
    return mSource(msg`Adjusts UI layout or styling in ${{ file: baseName }}`);
  }
  return mSource(
    msg`Updates logic (+${{ add: addedTexts.length }}/-${{ del: removedTexts.length }}) in ${{ file: baseName }}`,
  );
}

/**
 * Flattens all files and diff hunks into a sequential cross-file hunk list
 * (`1..N`) with zero-extra-LLM 1-line rationale summaries for hunk-by-hunk review.
 */
export function extractReviewHunkTargets(
  files: ReadonlyArray<ReviewDiffFileLike>,
): readonly ReviewHunkTarget[] {
  const raw: Array<Omit<ReviewHunkTarget, "index" | "total">> = [];

  for (const file of files) {
    const baseName = file.path.split("/").pop() ?? file.path;

    if (file.rows && file.rows.length > 0) {
      let currentHeader = baseName;
      let added: string[] = [];
      let removed: string[] = [];
      let sawHunk = false;

      const flush = () => {
        if (!sawHunk && added.length === 0 && removed.length === 0) return;
        raw.push({
          fileId: file.id,
          filePath: file.path,
          hunkHeader: currentHeader,
          additions: added.length,
          deletions: removed.length,
          rationale: inferHunkRationale(file.path, added, removed),
        });
        added = [];
        removed = [];
      };

      for (const row of file.rows) {
        if (row.kind === "hunk") {
          flush();
          sawHunk = true;
          currentHeader = (row.text ?? row.content ?? row.label ?? baseName).trim() || baseName;
          continue;
        }
        if (row.kind === "line") {
          const lineText = row.content ?? row.text ?? "";
          if (row.change === "addition" || row.change === "add") {
            added.push(lineText);
          } else if (row.change === "deletion" || row.change === "del") {
            removed.push(lineText);
          }
        }
      }
      flush();
      if (sawHunk || (file.additions ?? 0) + (file.deletions ?? 0) > 0) {
        continue;
      }
    }

    const hunks = (file.hunks ?? []) as ReadonlyArray<ReviewDiffHunkLike>;
    if (hunks.length === 0) {
      raw.push({
        fileId: file.id,
        filePath: file.path,
        hunkHeader: baseName,
        additions: file.additions ?? 0,
        deletions: file.deletions ?? 0,
        rationale: mSource(
          msg`Modifies ${{ file: baseName }} (+${{ add: file.additions ?? 0 }}/-${{ del: file.deletions ?? 0 }})`,
        ),
      });
      continue;
    }

    for (const hunk of hunks) {
      const addedTexts: string[] = [];
      const removedTexts: string[] = [];
      for (const line of hunk.lines ?? []) {
        const k = line.kind ?? line.type ?? "";
        const txt = line.text ?? line.content ?? "";
        if (k === "add" || k === "addition" || k === "+") addedTexts.push(txt);
        else if (k === "del" || k === "delete" || k === "deletion" || k === "-")
          removedTexts.push(txt);
      }
      raw.push({
        fileId: file.id,
        filePath: file.path,
        hunkHeader: hunk.header?.trim() || hunk.hunkSpecs?.trim() || baseName,
        additions: addedTexts.length,
        deletions: removedTexts.length,
        rationale: inferHunkRationale(file.path, addedTexts, removedTexts),
      });
    }
  }

  const total = raw.length;
  return raw.map((item, idx) => ({
    ...item,
    index: idx,
    total,
  }));
}

export function stepReviewHunkIndex(current: number, delta: number, total: number): number {
  if (total <= 0) return 0;
  return (((current + delta) % total) + total) % total;
}
