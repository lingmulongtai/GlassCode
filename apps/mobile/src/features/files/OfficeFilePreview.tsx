import { isZipError } from "@t3tools/client-runtime/zip/error";
import { officePreviewUrl, type OfficePreviewKind } from "@t3tools/shared/filePreview";
import { fetch } from "expo/fetch";
import { File } from "expo-file-system";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Image, Platform, Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { WebView } from "react-native-webview";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { useGlassHeaderTopInset } from "../../components/ui/GlassHeaderOverlayContext";
import { GlassSurface } from "../../components/ui/GlassSurface";
import {
  useContentBottomInset,
  useContentTopInset,
  useUnadjustedBottomInset,
} from "../../components/ui/useBarInset";
import { cn } from "../../lib/cn";
import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { FilePreviewLoading } from "./FilePreviewFeedback";
import {
  parsePptxBuffer,
  PPTX_MAX_BYTES,
  type ParsedPptxDeck,
  type PptxSlide,
  type PptxTable,
} from "./pptxParser";

export type NonEpubOfficePreviewKind = Exclude<OfficePreviewKind, "epub">;

export interface OfficeFilePreviewProps {
  readonly uri: string | null;
  readonly name: string;
  readonly kind: NonEpubOfficePreviewKind;
  readonly onOpenExternal?: () => void;
  readonly onShare?: () => void;
  readonly sharing?: boolean;
  readonly onRetry?: () => void;
}

const OFFICE_PREVIEW_PROBE_SCRIPT =
  '(function(){if(!document.getElementById("t3-office-preview")&&window.ReactNativeWebView){window.ReactNativeWebView.postMessage(JSON.stringify({type:"office-unavailable"}));}})();true;';

const ANDROID_SLIDE_CARD_DARK_SHADE = "rgba(10, 14, 24, 0.58)";
const ANDROID_SLIDE_CARD_LIGHT_SHADE = "rgba(255, 255, 255, 0.24)";
const ANDROID_SLIDE_CARD_DARK_RIM = "rgba(255, 255, 255, 0.16)";
const ANDROID_HEADER_DARK_SHADE = "rgba(10, 14, 24, 0.5)";

const isLocalUri = (uri: string) => /^(file|content):/.test(uri);

async function readBoundedPptxBytes(uri: string, signal: AbortSignal): Promise<ArrayBuffer> {
  if (isLocalUri(uri)) {
    const file = new File(uri);
    if ((file.size ?? 0) > PPTX_MAX_BYTES) {
      throw new Error("Presentation exceeds the 25 MB preview limit.");
    }
    const buffer = await file.arrayBuffer();
    if (buffer.byteLength > PPTX_MAX_BYTES) {
      throw new Error("Presentation exceeds the 25 MB preview limit.");
    }
    return buffer;
  }

  const response = await fetch(uri, { signal });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const declaredSize = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredSize) && declaredSize > PPTX_MAX_BYTES) {
    throw new Error("Presentation exceeds the 25 MB preview limit.");
  }

  if (!response.body) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > PPTX_MAX_BYTES) {
      throw new Error("Presentation exceeds the 25 MB preview limit.");
    }
    return buffer;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > PPTX_MAX_BYTES) {
        throw new Error("Presentation exceeds the 25 MB preview limit.");
      }
      chunks.push(value);
    }
  } finally {
    void reader.cancel().catch(() => {});
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined.buffer;
}

function parseWebViewMessage(
  raw: string,
): "office-ready" | "office-error" | "office-unavailable" | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || !("type" in parsed)) return null;
    const type = (parsed as { readonly type?: unknown }).type;
    if (type === "office-ready" || type === "office-error" || type === "office-unavailable") {
      return type;
    }
  } catch {
    // Non-JSON messages are ignored.
  }
  return null;
}

function CompactActionPill(props: {
  readonly label: string;
  readonly icon: AppSymbolName;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      disabled={props.disabled}
      onPress={props.onPress}
      className={cn(
        "min-h-[34px] flex-row items-center gap-1.5 rounded-full border border-border-subtle bg-subtle px-3 py-1.5 active:opacity-70",
        props.disabled && "opacity-50",
      )}
    >
      <SymbolView name={props.icon} size={13} tintColorClassName="accent-icon" type="monochrome" />
      <Text className="text-xs font-t3-semibold text-foreground">{props.label}</Text>
    </Pressable>
  );
}

function PptxTableView(props: { readonly table: PptxTable }) {
  return (
    <ScrollView
      horizontal
      nestedScrollEnabled
      showsHorizontalScrollIndicator={false}
      className="rounded-xl border border-border-subtle"
    >
      <View>
        {props.table.rows.map((row, rowIndex) => (
          <View
            key={row.id}
            className={cn(
              "flex-row",
              rowIndex === 0 && "bg-subtle/80",
              rowIndex > 0 && "border-t border-border-subtle",
            )}
          >
            {row.cells.map((cell, cellIndex) => (
              <View
                key={cell.id}
                className={cn(
                  "min-w-[96px] max-w-[200px] px-2.5 py-2",
                  cellIndex > 0 && "border-l border-border-subtle",
                )}
              >
                <Text
                  selectable
                  className={cn(
                    "text-xs leading-snug",
                    rowIndex === 0
                      ? "font-t3-semibold text-foreground"
                      : "text-foreground-secondary",
                  )}
                >
                  {cell.text || " "}
                </Text>
              </View>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function bulletGlyph(level: number): string {
  if (level <= 0) return "•";
  if (level === 1) return "◦";
  return "▪";
}

function PptxSlideCard(props: {
  readonly slide: PptxSlide;
  readonly totalSlides: number;
  readonly minHeight: number;
  readonly isDark: boolean;
  readonly deckName: string;
}) {
  const { slide } = props;
  const gt = useGT();
  const [notesExpanded, setNotesExpanded] = useState(false);
  const hasBody =
    slide.title !== null ||
    slide.subtitle !== null ||
    slide.paragraphs.length > 0 ||
    slide.tables.length > 0 ||
    slide.images.length > 0;

  const inner = (
    <View style={{ minHeight: props.minHeight }} className="justify-between">
      <View className="gap-3 p-4">
        <View className="flex-row items-center justify-between gap-2">
          <View className="rounded-full bg-subtle px-2.5 py-0.5">
            <Text className="text-[11px] font-t3-semibold tabular-nums text-foreground-muted">
              {gt("Slide {number} of {total}", {
                number: String(slide.number),
                total: String(props.totalSlides),
              })}
            </Text>
          </View>
          {slide.hidden ? (
            <View className="rounded-full bg-subtle px-2 py-0.5">
              <Text className="text-[11px] font-t3-medium text-foreground-muted">
                {gt("Hidden")}
              </Text>
            </View>
          ) : null}
        </View>

        {slide.title ? (
          <Text selectable className="text-lg font-t3-bold leading-snug text-foreground">
            {slide.title}
          </Text>
        ) : null}

        {slide.subtitle ? (
          <Text selectable className="text-sm leading-normal text-foreground-secondary">
            {slide.subtitle}
          </Text>
        ) : null}

        {slide.paragraphs.length > 0 ? (
          <View className="gap-1.5">
            {slide.paragraphs.map((paragraph) => (
              <View
                key={paragraph.id}
                className="flex-row items-start gap-2"
                style={paragraph.level > 0 ? { paddingLeft: paragraph.level * 14 } : undefined}
              >
                {paragraph.bullet ? (
                  <Text className="mt-[1px] text-sm leading-relaxed text-foreground-muted">
                    {bulletGlyph(paragraph.level)}
                  </Text>
                ) : null}
                <Text selectable className="min-w-0 flex-1 text-sm leading-relaxed text-foreground">
                  {paragraph.text}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        {slide.images.length > 0 ? (
          <View className="gap-2.5">
            {slide.images.map((image) => {
              const ratio =
                image.width !== null && image.height !== null && image.height > 0
                  ? Math.min(3, Math.max(0.5, image.width / image.height))
                  : 16 / 9;
              return (
                <View
                  key={image.id}
                  className="overflow-hidden rounded-xl border border-border-subtle bg-subtle/40"
                >
                  <Image
                    source={{ uri: image.uri }}
                    resizeMode="contain"
                    accessibilityLabel={image.alt ?? props.deckName}
                    style={{ width: "100%", aspectRatio: ratio }}
                  />
                </View>
              );
            })}
          </View>
        ) : null}

        {slide.tables.length > 0 ? (
          <View className="gap-2.5">
            {slide.tables.map((table) => (
              <PptxTableView key={table.id} table={table} />
            ))}
          </View>
        ) : null}

        {!hasBody ? (
          <View className="flex-1 items-center justify-center py-6">
            <Text className="text-xs text-foreground-muted">{gt("No text on this slide")}</Text>
          </View>
        ) : null}
      </View>

      {slide.notes ? (
        <View className="border-t border-border-subtle">
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: notesExpanded }}
            onPress={() => setNotesExpanded((current) => !current)}
            className="min-h-[40px] flex-row items-center justify-between gap-2 px-4 py-2.5 active:bg-subtle"
          >
            <View className="flex-row items-center gap-1.5">
              <SymbolView
                name="doc.text"
                size={13}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
              <Text className="text-xs font-t3-medium text-foreground-muted">
                {gt("Speaker notes")}
              </Text>
            </View>
            <SymbolView
              name={notesExpanded ? "chevron.up" : "chevron.down"}
              size={12}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          </Pressable>
          {notesExpanded ? (
            <View className="px-4 pb-3.5">
              <Text selectable className="text-xs leading-relaxed text-foreground-secondary">
                {slide.notes}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );

  if (Platform.OS === "android") {
    return (
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={22}
        blurRadius={18}
        refraction={0.18}
        rimColor={props.isDark ? ANDROID_SLIDE_CARD_DARK_RIM : undefined}
        shadeColor={props.isDark ? ANDROID_SLIDE_CARD_DARK_SHADE : ANDROID_SLIDE_CARD_LIGHT_SHADE}
        className="overflow-hidden"
      >
        {inner}
      </GlassSurface>
    );
  }

  return (
    <View className="overflow-hidden rounded-[20px] border border-border bg-card">{inner}</View>
  );
}

type PptxLoadState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly deck: ParsedPptxDeck }
  | { readonly status: "error"; readonly detail: string; readonly retryable: boolean };

function PptxDeckLoader(props: {
  readonly uri: string;
  readonly name: string;
  readonly onOpenExternal?: () => void;
  readonly onShare?: () => void;
  readonly sharing?: boolean;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const isAndroid = Platform.OS === "android";
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const { width: viewportWidth } = useWindowDimensions();
  const headerInset = useContentTopInset();
  const glassHeaderTopInset = useGlassHeaderTopInset();
  const bottomInset = useContentBottomInset();
  const androidBottomInset = useUnadjustedBottomInset();
  const topInset = headerInset + glassHeaderTopInset;
  const [state, setState] = useState<PptxLoadState>({ status: "loading" });
  const [browseMode, setBrowseMode] = useState<"vertical" | "horizontal">("vertical");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches and parses bounded PPTX bytes and aborts on cleanup
  useEffect(() => {
    const controller = new AbortController();
    void readBoundedPptxBytes(props.uri, controller.signal)
      .then((bytes) => parsePptxBuffer(bytes, { signal: controller.signal }))
      .then((deck) => {
        if (!controller.signal.aborted) {
          setState({ status: "ready", deck });
        }
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        const encrypted = isZipError(cause) && cause.code === "password-required";
        const detail = encrypted
          ? gt("Password-protected presentations must be opened in another app.")
          : cause instanceof Error && cause.message.includes("25 MB")
            ? gt("Presentations over 25 MB can be opened in another app or saved.")
            : gt(
                "This presentation could not be rendered here. Open it in another app or save it.",
              );
        setState({ status: "error", detail, retryable: !encrypted });
      });
    return () => controller.abort();
  }, [props.uri, gt]);

  if (state.status === "loading") {
    return (
      <View
        className="flex-1 bg-sheet android:bg-transparent"
        style={topInset > 0 ? { paddingTop: topInset } : undefined}
      >
        <FilePreviewLoading message={gt("Loading slides...")} />
      </View>
    );
  }

  if (state.status === "error") {
    return (
      <View
        className="flex-1 items-center justify-center bg-sheet px-6 android:bg-transparent"
        style={topInset > 0 ? { paddingTop: topInset } : undefined}
      >
        <EmptyState
          title={props.name}
          detail={state.detail}
          action={
            <View className="flex-row flex-wrap gap-2.5">
              {props.onOpenExternal ? (
                <Button
                  tone="primary"
                  size="compact"
                  label={gt("Open in another app")}
                  icon="arrow.up.right"
                  onPress={props.onOpenExternal}
                />
              ) : null}
              {props.onShare ? (
                <Button
                  tone={props.onOpenExternal ? "secondary" : "primary"}
                  size="compact"
                  label={gt("Save or share")}
                  icon="square.and.arrow.up"
                  loading={props.sharing}
                  onPress={props.onShare}
                />
              ) : null}
              {state.retryable ? (
                <Button
                  tone="secondary"
                  size="compact"
                  label={gt("Try again")}
                  onPress={props.onRetry}
                />
              ) : null}
            </View>
          }
        />
      </View>
    );
  }

  const { deck } = state;
  const horizontalPadding = 16;
  const cardWidth = Math.max(240, Math.min(viewportWidth - horizontalPadding * 2, 760));
  const slideMinHeight = Math.round(Math.min(420, Math.max(180, cardWidth / deck.aspectRatio)));
  const canToggleLayout = deck.slides.length > 1;

  const headerStripInner = (
    <View className="flex-row flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
      <View className="min-w-0 flex-row items-center gap-2">
        <SymbolView
          name="square.grid.2x2"
          size={16}
          tintColorClassName="accent-icon"
          type="monochrome"
        />
        <View className="min-w-0">
          <Text className="text-xs font-t3-semibold tabular-nums text-foreground">
            {gt("{count, plural, one {{count} slide} other {{count} slides}}", {
              count: deck.totalSlideCount,
            })}
          </Text>
          {deck.truncatedSlides ? (
            <Text className="text-[11px] text-foreground-muted">
              {gt("Showing first {count}", { count: String(deck.slides.length) })}
            </Text>
          ) : null}
        </View>
      </View>

      <View className="flex-row items-center gap-2">
        {canToggleLayout ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              browseMode === "vertical"
                ? gt("Switch to horizontal slide carousel")
                : gt("Switch to vertical slide list")
            }
            onPress={() =>
              setBrowseMode((current) => (current === "vertical" ? "horizontal" : "vertical"))
            }
            className="h-[34px] w-[34px] items-center justify-center rounded-full border border-border-subtle bg-subtle active:opacity-70"
          >
            <SymbolView
              name={browseMode === "vertical" ? "square.split.2x1" : "square.grid.2x2"}
              size={14}
              tintColorClassName="accent-icon"
              type="monochrome"
            />
          </Pressable>
        ) : null}
        {props.onOpenExternal ? (
          <CompactActionPill
            label={gt("Open")}
            icon="arrow.up.right"
            onPress={props.onOpenExternal}
          />
        ) : null}
        {props.onShare ? (
          <CompactActionPill
            label={gt("Share")}
            icon="square.and.arrow.up"
            disabled={props.sharing}
            onPress={props.onShare}
          />
        ) : null}
      </View>
    </View>
  );

  const headerStrip = isAndroid ? (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="wallpaper"
      cornerRadius={18}
      blurRadius={16}
      refraction={0.18}
      rimColor={isDark ? ANDROID_SLIDE_CARD_DARK_RIM : undefined}
      shadeColor={isDark ? ANDROID_HEADER_DARK_SHADE : undefined}
      className="overflow-hidden"
    >
      {headerStripInner}
    </GlassSurface>
  ) : (
    <View className="overflow-hidden rounded-2xl border border-border bg-card">
      {headerStripInner}
    </View>
  );

  return (
    <View className="flex-1 bg-sheet android:bg-transparent">
      <NativeScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{
          paddingTop: 12 + topInset,
          paddingBottom: Math.max(bottomInset, androidBottomInset, 16) + 16,
          paddingHorizontal: horizontalPadding,
          gap: 14,
        }}
      >
        <View className="mx-auto w-full max-w-[760px]">{headerStrip}</View>
        {browseMode === "horizontal" ? (
          <ScrollView
            horizontal
            nestedScrollEnabled
            showsHorizontalScrollIndicator={false}
            decelerationRate="fast"
            snapToInterval={cardWidth + 12}
            snapToAlignment="start"
            contentContainerStyle={{ gap: 12 }}
          >
            {deck.slides.map((slide) => (
              <View key={slide.number} style={{ width: cardWidth }}>
                <PptxSlideCard
                  slide={slide}
                  totalSlides={deck.totalSlideCount}
                  minHeight={slideMinHeight}
                  isDark={isDark}
                  deckName={props.name}
                />
              </View>
            ))}
          </ScrollView>
        ) : (
          <View className="mx-auto w-full max-w-[760px] gap-4">
            {deck.slides.map((slide) => (
              <PptxSlideCard
                key={slide.number}
                slide={slide}
                totalSlides={deck.totalSlideCount}
                minHeight={slideMinHeight}
                isDark={isDark}
                deckName={props.name}
              />
            ))}
          </View>
        )}
      </NativeScrollView>
    </View>
  );
}

function OfficeUnavailableFallback(props: {
  readonly name: string;
  readonly kind: NonEpubOfficePreviewKind;
  readonly onOpenExternal?: () => void;
  readonly onShare?: () => void;
  readonly sharing?: boolean;
}) {
  const gt = useGT();
  const isAndroid = Platform.OS === "android";
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const headerInset = useContentTopInset();
  const glassHeaderTopInset = useGlassHeaderTopInset();
  const topInset = headerInset + glassHeaderTopInset;
  const formatLabel = props.kind.toUpperCase();

  const cardBody = (
    <View className="gap-3">
      <View className="self-start rounded-full border border-border-subtle bg-subtle px-2.5 py-0.5">
        <Text className="text-[11px] font-t3-bold tracking-wide text-foreground-secondary">
          {formatLabel}
        </Text>
      </View>
      <Text textRole="headline" className="font-t3-bold text-foreground">
        {props.name}
      </Text>
      <Text
        textRole="footnote"
        className="font-sans leading-relaxed text-foreground-muted android:text-foreground-secondary"
      >
        {gt(
          "In-app preview for {format} is unavailable on this server. Open it in another app or save it.",
          {
            format: formatLabel,
          },
        )}
      </Text>
      {props.onOpenExternal || props.onShare ? (
        <View className="mt-1 flex-row flex-wrap gap-2.5">
          {props.onOpenExternal ? (
            <Button
              tone="primary"
              size="compact"
              label={gt("Open in another app")}
              icon="arrow.up.right"
              onPress={props.onOpenExternal}
            />
          ) : null}
          {props.onShare ? (
            <Button
              tone={props.onOpenExternal ? "secondary" : "primary"}
              size="compact"
              label={gt("Save or share")}
              icon="square.and.arrow.up"
              loading={props.sharing}
              onPress={props.onShare}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );

  return (
    <View
      className="flex-1 items-center justify-center bg-sheet px-6 android:bg-transparent"
      style={topInset > 0 ? { paddingTop: topInset } : undefined}
    >
      <View className="w-full max-w-[420px]">
        {isAndroid ? (
          <GlassSurface
            tuningGroup="containers"
            backdropChannel="wallpaper"
            cornerRadius={24}
            blurRadius={16}
            refraction={0.18}
            rimColor={isDark ? ANDROID_SLIDE_CARD_DARK_RIM : undefined}
            shadeColor={isDark ? ANDROID_HEADER_DARK_SHADE : undefined}
            className="p-5"
          >
            {cardBody}
          </GlassSurface>
        ) : (
          <View className="rounded-[22px] border border-border bg-card p-5">{cardBody}</View>
        )}
      </View>
    </View>
  );
}

export function OfficeFilePreview(props: OfficeFilePreviewProps) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const header = useContentTopInset();
  const glassHeaderTopInset = useGlassHeaderTopInset();
  const topInset = header + glassHeaderTopInset;
  const bottom = useContentBottomInset();
  const [fallbackForUri, setFallbackForUri] = useState<string | null>(null);
  const [fallbackAttempt, setFallbackAttempt] = useState(0);

  if (!props.uri) {
    return (
      <View
        className="flex-1 bg-sheet android:bg-transparent"
        style={topInset > 0 ? { paddingTop: topInset } : undefined}
      >
        <FilePreviewLoading message={gt("Loading file...")} />
      </View>
    );
  }

  const viewerUrl = officePreviewUrl(props.uri, {
    name: props.name,
    kind: props.kind,
    theme: themeAppearance,
  });
  const useFallback = viewerUrl === null || fallbackForUri === props.uri;

  if (useFallback) {
    if (props.kind === "pptx") {
      return (
        <PptxDeckLoader
          key={`${props.uri}:${fallbackAttempt}`}
          uri={props.uri}
          name={props.name}
          onOpenExternal={props.onOpenExternal}
          onShare={props.onShare}
          sharing={props.sharing}
          onRetry={() => {
            setFallbackAttempt((count) => count + 1);
            props.onRetry?.();
          }}
        />
      );
    }
    return (
      <OfficeUnavailableFallback
        name={props.name}
        kind={props.kind}
        onOpenExternal={props.onOpenExternal}
        onShare={props.onShare}
        sharing={props.sharing}
      />
    );
  }

  const page = viewerUrl.split("#", 1)[0];
  const triggerFallback = () => setFallbackForUri(props.uri);

  return (
    <View
      className="flex-1 bg-sheet android:bg-transparent"
      style={{ flex: 1, paddingTop: topInset, paddingBottom: bottom }}
    >
      <WebView
        source={{ uri: viewerUrl }}
        originWhitelist={["*"]}
        accessibilityLabel={props.name}
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction
        allowFileAccess={false}
        mixedContentMode="never"
        textZoom={100}
        injectedJavaScript={OFFICE_PREVIEW_PROBE_SCRIPT}
        onMessage={(event) => {
          const type = parseWebViewMessage(event.nativeEvent.data);
          if (type === "office-unavailable" || type === "office-error") {
            triggerFallback();
          }
        }}
        onShouldStartLoadWithRequest={(request) =>
          request.url === "about:srcdoc" ||
          request.url === "about:blank" ||
          request.url.split("#", 1)[0] === page
        }
        onOpenWindow={(event) => {
          void tryOpenWebLink(event.nativeEvent.targetUrl, "file-preview");
        }}
        onError={triggerFallback}
        onHttpError={(event) => {
          if (event.nativeEvent.url.split("#", 1)[0] === page) {
            triggerFallback();
          }
        }}
        startInLoadingState
        renderLoading={() => <FilePreviewLoading message={gt("Loading file...")} />}
        style={{ flex: 1, backgroundColor: "transparent" }}
      />
    </View>
  );
}
