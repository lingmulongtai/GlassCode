import { officePreviewUrl, type OfficePreviewKind } from "@t3tools/shared/filePreview";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Platform, View } from "react-native";
import { WebView } from "react-native-webview";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useGlassHeaderTopInset } from "../../components/ui/GlassHeaderOverlayContext";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useContentBottomInset, useContentTopInset } from "../../components/ui/useBarInset";
import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { FilePreviewLoading } from "./FilePreviewFeedback";
import { PptxPresentationViewer } from "./PptxPresentationViewer";

export type NonEpubOfficePreviewKind = Exclude<OfficePreviewKind, "epub">;

export interface OfficeFilePreviewProps {
  readonly uri: string | null;
  readonly name: string;
  readonly kind: NonEpubOfficePreviewKind;
  readonly sizeBytes?: number | null;
  readonly cacheKey?: string;
  readonly fileRevision?: string | null;
  readonly bypassCache?: boolean;
  readonly onOpenExternal?: () => void;
  readonly onSave?: () => void;
  readonly saving?: boolean;
  readonly onShare?: () => void;
  readonly sharing?: boolean;
  readonly onRetry?: () => void;
  readonly onCachedFileReady?: (localUri: string | null) => void;
}

const OFFICE_PREVIEW_PROBE_SCRIPT =
  '(function(){if(!document.getElementById("t3-office-preview")&&window.ReactNativeWebView){window.ReactNativeWebView.postMessage(JSON.stringify({type:"office-unavailable"}));}})();true;';

const ANDROID_CARD_DARK_RIM = "rgba(255, 255, 255, 0.16)";
const ANDROID_HEADER_DARK_SHADE = "rgba(10, 14, 24, 0.5)";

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

function OfficeUnavailableFallback(props: {
  readonly name: string;
  readonly kind: NonEpubOfficePreviewKind;
  readonly onOpenExternal?: () => void;
  readonly onSave?: () => void;
  readonly saving?: boolean;
  readonly onShare?: () => void;
  readonly sharing?: boolean;
  readonly onRetry?: () => void;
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
        {gt`In-app preview for ${{ format: formatLabel }} is unavailable on this server. Open it in another app or save it.`}
      </Text>
      {props.onOpenExternal || props.onSave || props.onShare || props.onRetry ? (
        <View className="mt-1 flex-row flex-wrap gap-2.5">
          {props.onOpenExternal ? (
            <Button
              tone="primary"
              size="compact"
              label={gt`Open in another app`}
              icon="arrow.up.right"
              onPress={props.onOpenExternal}
            />
          ) : null}
          {props.onSave ? (
            <Button
              tone={props.onOpenExternal ? "secondary" : "primary"}
              size="compact"
              label={gt`Save to Downloads`}
              icon="arrow.down.to.line"
              loading={props.saving}
              onPress={props.onSave}
            />
          ) : null}
          {props.onShare ? (
            <Button
              tone={props.onOpenExternal || props.onSave ? "secondary" : "primary"}
              size="compact"
              label={props.onSave ? gt`Share` : gt`Save or share`}
              icon="square.and.arrow.up"
              loading={props.sharing}
              onPress={props.onShare}
            />
          ) : null}
          {props.onRetry ? (
            <Button tone="secondary" size="compact" label={gt`Try again`} onPress={props.onRetry} />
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
            rimColor={isDark ? ANDROID_CARD_DARK_RIM : undefined}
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
  const [retryAttempt, setRetryAttempt] = useState(0);

  if (!props.uri) {
    return (
      <View
        className="flex-1 bg-sheet android:bg-transparent"
        style={topInset > 0 ? { paddingTop: topInset } : undefined}
      >
        <FilePreviewLoading message={gt`Loading file...`} />
      </View>
    );
  }

  if (props.kind === "pptx") {
    return (
      <PptxPresentationViewer
        key={`${props.cacheKey ?? props.uri}:${retryAttempt}`}
        uri={props.uri}
        name={props.name}
        sizeBytes={props.sizeBytes}
        cacheKey={props.cacheKey}
        fileRevision={props.fileRevision}
        bypassCache={Boolean(props.bypassCache) || retryAttempt > 0}
        onOpenExternal={props.onOpenExternal}
        onSave={props.onSave}
        saving={props.saving}
        onShare={props.onShare}
        sharing={props.sharing}
        onCachedFileReady={props.onCachedFileReady}
        onRetry={() => {
          setRetryAttempt((count) => count + 1);
          props.onRetry?.();
        }}
      />
    );
  }

  const viewerUrl = officePreviewUrl(props.uri, {
    name: props.name,
    kind: props.kind,
    theme: themeAppearance,
  });

  if (viewerUrl === null || fallbackForUri === props.uri) {
    return (
      <OfficeUnavailableFallback
        name={props.name}
        kind={props.kind}
        onOpenExternal={props.onOpenExternal}
        onSave={props.onSave}
        saving={props.saving}
        onShare={props.onShare}
        sharing={props.sharing}
        onRetry={() => {
          setFallbackForUri(null);
          setRetryAttempt((count) => count + 1);
          props.onRetry?.();
        }}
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
        renderLoading={() => <FilePreviewLoading message={gt`Loading file...`} />}
        style={{ flex: 1, backgroundColor: "transparent" }}
      />
    </View>
  );
}
