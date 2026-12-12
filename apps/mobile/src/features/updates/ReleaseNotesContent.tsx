import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import {
  parseReleaseNoteBlocks,
  type ReleaseNoteBlock,
  type ReleaseNoteInlineSpan,
} from "./release-notes";

function spanSignature(span: ReleaseNoteInlineSpan): string {
  return span.kind === "link" ? `link:${span.label}:${span.url}` : `${span.kind}:${span.text}`;
}

function blockSignature(block: ReleaseNoteBlock): string {
  if (block.kind === "heading") return `heading:${block.text}`;
  const content = block.spans.map(spanSignature).join("|");
  return block.kind === "bullet" ? `bullet:${block.indent}:${content}` : `paragraph:${content}`;
}

function renderInlineSpans(spans: readonly ReleaseNoteInlineSpan[]) {
  const seen = new Map<string, number>();
  return spans.map((span) => {
    const signature = spanSignature(span);
    const occurrence = (seen.get(signature) ?? 0) + 1;
    seen.set(signature, occurrence);
    const key = `${signature}#${occurrence}`;

    if (span.kind === "bold") {
      return (
        <Text key={key} className="font-t3-semibold text-foreground">
          {span.text}
        </Text>
      );
    }
    if (span.kind === "code") {
      return (
        <Text key={key} className="font-t3-mono text-foreground">
          {span.text}
        </Text>
      );
    }
    if (span.kind === "link") {
      return (
        <Text
          key={key}
          accessibilityRole="link"
          className="text-primary-text underline"
          onPress={() => void tryOpenExternalUrl(span.url)}
        >
          {span.label}
        </Text>
      );
    }
    return span.text;
  });
}

export function ReleaseNotesContent(props: {
  readonly markdown: string;
  readonly compact?: boolean;
}) {
  const blocks = parseReleaseNoteBlocks(props.markdown);
  if (blocks.length === 0) return null;

  const textRole = props.compact ? "footnote" : "body";
  const bulletDotTopOffset = props.compact ? 7 : 8;
  const seen = new Map<string, number>();

  return (
    <View className={props.compact ? "gap-2" : "gap-3"}>
      {blocks.map((block) => {
        const signature = blockSignature(block);
        const occurrence = (seen.get(signature) ?? 0) + 1;
        seen.set(signature, occurrence);
        const key = `${signature}#${occurrence}`;

        if (block.kind === "heading") {
          return (
            <Text key={key} textRole={textRole} className="mt-1 font-t3-semibold text-foreground">
              {block.text}
            </Text>
          );
        }
        if (block.kind === "bullet") {
          return (
            <View
              key={key}
              className="flex-row items-start gap-2.5"
              style={block.indent > 0 ? { paddingLeft: 16 } : undefined}
            >
              <View
                accessibilityElementsHidden
                className="size-1.5 shrink-0 rounded-full bg-primary"
                style={{ marginTop: bulletDotTopOffset }}
              />
              <Text
                selectable
                textRole={textRole}
                className="min-w-0 flex-1 text-foreground-secondary"
              >
                {renderInlineSpans(block.spans)}
              </Text>
            </View>
          );
        }
        return (
          <Text key={key} selectable textRole={textRole} className="text-foreground-secondary">
            {renderInlineSpans(block.spans)}
          </Text>
        );
      })}
    </View>
  );
}
