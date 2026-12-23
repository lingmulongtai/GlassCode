export const EMU_PER_PX = 9525;
export const DEFAULT_SLIDE_WIDTH = 1280;
export const DEFAULT_SLIDE_HEIGHT = 720;

export interface XmlNode {
  readonly name: string;
  readonly rawName: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: readonly XmlNode[];
  readonly text: string;
}

interface MutableXmlNode {
  name: string;
  rawName: string;
  attrs: Record<string, string>;
  children: MutableXmlNode[];
  textParts: string[];
}

export interface OoxmlRelationship {
  readonly id: string;
  readonly type: string;
  readonly target: string;
  readonly external: boolean;
}

const SUPPORTED_MC_REQUIRES = new Set(["p14", "p15", "p159", "a14", "asvg"]);

export function decodeXmlEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g,
    (match, entity: string) => {
      switch (entity) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        default: {
          const codePoint =
            entity.startsWith("#x") || entity.startsWith("#X")
              ? Number.parseInt(entity.slice(2), 16)
              : Number.parseInt(entity.slice(1), 10);
          if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) {
            return match;
          }
          try {
            return String.fromCodePoint(codePoint);
          } catch {
            return match;
          }
        }
      }
    },
  );
}

function localNameOf(rawTag: string): string {
  const colon = rawTag.indexOf(":");
  return colon >= 0 ? rawTag.slice(colon + 1) : rawTag;
}

function isWhitespaceCode(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13;
}

function parseAttributesFromSlice(
  source: string,
  start: number,
  end: number,
): Record<string, string> {
  const attrs: Record<string, string> = {};
  let i = start;
  while (i < end) {
    while (i < end && isWhitespaceCode(source.charCodeAt(i))) i += 1;
    const nameStart = i;
    while (
      i < end &&
      !isWhitespaceCode(source.charCodeAt(i)) &&
      source.charCodeAt(i) !== 61 // '='
    ) {
      i += 1;
    }
    const nameEnd = i;
    while (i < end && isWhitespaceCode(source.charCodeAt(i))) i += 1;
    if (i >= end || source.charCodeAt(i) !== 61) {
      if (i === nameStart) i += 1;
      continue;
    }
    i += 1; // '='
    while (i < end && isWhitespaceCode(source.charCodeAt(i))) i += 1;
    if (i >= end) break;
    const quote = source.charCodeAt(i);
    if (quote !== 34 && quote !== 39) continue; // '"' or "'"
    i += 1;
    const valStart = i;
    while (i < end && source.charCodeAt(i) !== quote) i += 1;
    const valEnd = i;
    if (i < end) i += 1;

    if (nameEnd > nameStart) {
      const rawName = source.slice(nameStart, nameEnd);
      const value = decodeXmlEntities(source.slice(valStart, valEnd));
      attrs[rawName] = value;
      const local = localNameOf(rawName);
      if (local !== rawName && !(local in attrs)) {
        attrs[local] = value;
      }
    }
  }
  return attrs;
}

function finalizeNode(node: MutableXmlNode): XmlNode {
  return {
    name: node.name,
    rawName: node.rawName,
    attrs: node.attrs,
    children: node.children.map(finalizeNode),
    text: node.textParts.length === 0 ? "" : node.textParts.join(""),
  };
}

/**
 * Lightweight iterative stack-based XML parser designed for OOXML parts.
 * Preserves tag nesting, namespaces, and exact text whitespace (critical for `<a:t>`).
 */
export function parseXml(xml: string): XmlNode | null {
  const len = xml.length;
  const stack: MutableXmlNode[] = [];
  let root: MutableXmlNode | null = null;
  let i = 0;

  while (i < len) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) {
      if (stack.length > 0 && i < len) {
        stack[stack.length - 1]!.textParts.push(decodeXmlEntities(xml.slice(i)));
      }
      break;
    }

    if (lt > i && stack.length > 0) {
      stack[stack.length - 1]!.textParts.push(decodeXmlEntities(xml.slice(i, lt)));
    }

    // Comment <!-- ... -->
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      i = end < 0 ? len : end + 3;
      continue;
    }

    // CDATA <![CDATA[ ... ]]>
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      const text = end < 0 ? xml.slice(lt + 9) : xml.slice(lt + 9, end);
      if (stack.length > 0) {
        stack[stack.length - 1]!.textParts.push(text);
      }
      i = end < 0 ? len : end + 3;
      continue;
    }

    // Processing instruction <? ... ?>
    if (xml.startsWith("<?", lt)) {
      const end = xml.indexOf("?>", lt + 2);
      i = end < 0 ? len : end + 2;
      continue;
    }

    // DOCTYPE or other declaration <! ... >
    if (xml.startsWith("<!", lt)) {
      let depth = 1;
      let cursor = lt + 2;
      while (cursor < len && depth > 0) {
        const ch = xml.charCodeAt(cursor);
        if (ch === 60) depth += 1;
        else if (ch === 62) depth -= 1;
        cursor += 1;
      }
      i = cursor;
      continue;
    }

    // Closing tag </...>
    if (lt + 1 < len && xml.charCodeAt(lt + 1) === 47) {
      const gt = xml.indexOf(">", lt + 2);
      if (gt < 0) break;
      const closeRaw = xml.slice(lt + 2, gt).trim();
      const closeLocal = localNameOf(closeRaw);
      for (let s = stack.length - 1; s >= 0; s -= 1) {
        if (stack[s]!.rawName === closeRaw || stack[s]!.name === closeLocal) {
          stack.length = s;
          break;
        }
      }
      i = gt + 1;
      continue;
    }

    // Opening or self-closing tag
    let cursor = lt + 1;
    while (
      cursor < len &&
      !isWhitespaceCode(xml.charCodeAt(cursor)) &&
      xml.charCodeAt(cursor) !== 62 && // '>'
      xml.charCodeAt(cursor) !== 47 // '/'
    ) {
      cursor += 1;
    }
    const rawName = xml.slice(lt + 1, cursor);
    if (!rawName) {
      i = lt + 1;
      continue;
    }

    const attrStart = cursor;
    let quote = 0;
    while (cursor < len) {
      const code = xml.charCodeAt(cursor);
      if (quote !== 0) {
        if (code === quote) quote = 0;
      } else if (code === 34 || code === 39) {
        quote = code;
      } else if (code === 62) {
        break;
      }
      cursor += 1;
    }
    if (cursor >= len) break;

    let attrEnd = cursor;
    let selfClosing = false;
    if (attrEnd > attrStart && xml.charCodeAt(attrEnd - 1) === 47) {
      selfClosing = true;
      attrEnd -= 1;
    }

    const node: MutableXmlNode = {
      name: localNameOf(rawName),
      rawName,
      attrs: parseAttributesFromSlice(xml, attrStart, attrEnd),
      children: [],
      textParts: [],
    };

    if (stack.length > 0) {
      stack[stack.length - 1]!.children.push(node);
    } else if (root === null) {
      root = node;
    }

    if (!selfClosing) {
      stack.push(node);
    }

    i = cursor + 1;
  }

  return root ? finalizeNode(root) : null;
}

export function isAlternateContentSupported(requiresAttr: string | undefined): boolean {
  if (!requiresAttr) return false;
  const tokens = requiresAttr.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  return tokens.every((token) => SUPPORTED_MC_REQUIRES.has(token));
}

/**
 * Returns a node's logical children, transparently resolving `<mc:AlternateContent>` blocks
 * by preferring supported `<mc:Choice>` branches and falling back to `<mc:Fallback>`.
 */
export function expandChildren(node: XmlNode): XmlNode[] {
  const out: XmlNode[] = [];
  for (const ch of node.children) {
    if (ch.name === "AlternateContent") {
      let chosen: XmlNode | null = null;
      let fallback: XmlNode | null = null;
      for (const branch of ch.children) {
        if (branch.name === "Choice" && chosen === null) {
          if (isAlternateContentSupported(branch.attrs.Requires)) {
            chosen = branch;
          }
        } else if (branch.name === "Fallback" && fallback === null) {
          fallback = branch;
        }
      }
      const selected = chosen ?? fallback;
      if (selected) {
        out.push(...expandChildren(selected));
      }
    } else {
      out.push(ch);
    }
  }
  return out;
}

export function child(node: XmlNode | null | undefined, localName: string): XmlNode | null {
  if (!node) return null;
  for (const ch of expandChildren(node)) {
    if (ch.name === localName) return ch;
  }
  return null;
}

export function children(node: XmlNode | null | undefined, localName?: string): XmlNode[] {
  if (!node) return [];
  const expanded = expandChildren(node);
  if (!localName) return expanded;
  return expanded.filter((ch) => ch.name === localName);
}

export function firstDescendant(
  node: XmlNode | null | undefined,
  localName: string,
): XmlNode | null {
  if (!node) return null;
  const queue: XmlNode[] = [...expandChildren(node)];
  for (let idx = 0; idx < queue.length; idx += 1) {
    const current = queue[idx]!;
    if (current.name === localName) return current;
    const next = expandChildren(current);
    for (const item of next) {
      queue.push(item);
    }
  }
  return null;
}

export function descendants(node: XmlNode | null | undefined, localName: string): XmlNode[] {
  if (!node) return [];
  const matches: XmlNode[] = [];
  const stack: XmlNode[] = [...expandChildren(node)].reverse();
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.name === localName) {
      matches.push(current);
    }
    const next = expandChildren(current);
    for (let idx = next.length - 1; idx >= 0; idx -= 1) {
      stack.push(next[idx]!);
    }
  }
  return matches;
}

export function attr(
  node: XmlNode | null | undefined,
  ...names: readonly string[]
): string | undefined {
  if (!node) return undefined;
  for (const name of names) {
    const value = node.attrs[name];
    if (value !== undefined) return value;
  }
  return undefined;
}

export function numAttr(
  node: XmlNode | null | undefined,
  ...names: readonly string[]
): number | undefined {
  const raw = attr(node, ...names);
  if (raw === undefined || raw.trim() === "") return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function boolAttr(
  node: XmlNode | null | undefined,
  ...names: readonly string[]
): boolean | undefined {
  const raw = attr(node, ...names);
  if (raw === undefined) return undefined;
  const lower = raw.trim().toLowerCase();
  if (lower === "1" || lower === "true") return true;
  if (lower === "0" || lower === "false") return false;
  return undefined;
}

export function emuToPx(emu: number): number {
  return emu / EMU_PER_PX;
}

export function angleToDeg(ooxmlAngle: number): number {
  return ooxmlAngle / 60000;
}

export function percentToFraction(ooxmlPercent: number): number {
  return ooxmlPercent / 100000;
}

export function ptFromHundredths(hundredths: number): number {
  return hundredths / 100;
}

export function normalizeZipPath(path: string): string {
  return path
    .replaceAll("\\", "/")
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "")
    .toLowerCase();
}

export function relsPathForPart(partPath: string): string {
  const normalized = partPath.replaceAll("\\", "/").replace(/^\/+/, "");
  const slash = normalized.lastIndexOf("/");
  if (slash < 0) return `_rels/${normalized}.rels`.toLowerCase();
  const dir = normalized.slice(0, slash);
  const name = normalized.slice(slash + 1);
  return `${dir}/_rels/${name}.rels`.toLowerCase();
}

export function resolveOoxmlTarget(sourcePartPath: string, target: string): string | null {
  const trimmed = target.trim();
  if (!trimmed || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return null;
  const normalizedTarget = trimmed.replaceAll("\\", "/").split("#", 1)[0]!.split("?", 1)[0]!;
  const segments = normalizedTarget.startsWith("/")
    ? []
    : sourcePartPath.replaceAll("\\", "/").replace(/^\/+/, "").split("/").slice(0, -1);

  for (const part of normalizedTarget.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (segments.length === 0) return null;
      segments.pop();
      continue;
    }
    segments.push(part);
  }
  return segments.length > 0 ? segments.join("/").toLowerCase() : null;
}

export function parseRelationships(relsXml: string): Map<string, OoxmlRelationship> {
  const rels = new Map<string, OoxmlRelationship>();
  const root = parseXml(relsXml);
  if (!root) return rels;
  for (const relNode of children(root, "Relationship")) {
    const id = attr(relNode, "Id");
    const target = attr(relNode, "Target");
    if (!id || !target) continue;
    rels.set(id, {
      id,
      type: attr(relNode, "Type") ?? "",
      target,
      external: attr(relNode, "TargetMode")?.toLowerCase() === "external",
    });
  }
  return rels;
}
