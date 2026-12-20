import { useAtomValue } from "@effect/atom-react";
import type { MenuAction } from "@react-native-menu/menu";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { threadErrorText } from "@t3tools/client-runtime/state/threads";
import { EnvironmentId, ThreadId, type MessageId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { useGT, useMessages } from "gt-react-native";
import { useMemo, useState } from "react";
import {
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import {
  FilePreviewModal,
  type FilePreviewItem,
  type FilePreviewSource,
} from "../../components/ui/FilePreviewModal";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { Menu } from "../../components/ui/Menu";
import { androidWallpaperTextShadow, PickerGlassCard } from "../../components/ui/PickerGlassCard";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { assetImageCacheKey } from "../../lib/assetImageSource";
import { cn } from "../../lib/cn";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { filePreviewKey } from "../../lib/filePreviewGallery";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { scopedThreadKey } from "../../lib/scopedEntities";
import type { MediaVideoPreviewSource } from "../../lib/videoPreviewSource";
import { useImageAssetUrlState } from "../../state/assets";
import { useProject, useThreadShell } from "../../state/entities";
import { useEnvironmentConnection } from "../../state/presentation";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRetryEnvironment } from "../connection/useRetryEnvironment";
import { fileRoutePathSegments } from "../files/filePath";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { ThreadMarkdownVideo } from "./ThreadMarkdownVideo";
import {
  countThreadGallerySources,
  extractThreadGallery,
  filterThreadGalleryBySources,
  groupThreadGalleryItemsByTime,
  THREAD_GALLERY_SOURCES,
  type ThreadGalleryCollection,
  type ThreadGalleryDocItem,
  type ThreadGalleryItemBase,
  type ThreadGalleryLinkItem,
  type ThreadGalleryMediaItem,
  type ThreadGallerySource,
  type ThreadGalleryTab,
  type ThreadGalleryTimeSection,
} from "./threadMediaGallery";
import { requestThreadMessageJump } from "./threadMessageJump";

export type ThreadMediaGalleryRouteParams = {
  readonly environmentId: string;
  readonly threadId: string;
  readonly initialTab?: ThreadGalleryTab;
};

const EMPTY_GALLERY: ThreadGalleryCollection = {
  media: [],
  docs: [],
  links: [],
};

const GRID_GAP = 6;
const GRID_HORIZONTAL_PADDING = 16;
const ANDROID_PREVIEW_GALLERY_LIMIT = 12;
const ANDROID_PREVIEW_GALLERY_BEFORE = 5;

// Subscribe to quietThreadAtom so streamed tokens do not re-parse markdown AST, while still
// reading full item text from threadAtom whenever structure or turn completion updates.
const galleryThreadProjectionAtomFamily = Atom.family((key: string) => {
  const separator = key.indexOf("\u0000");
  const ref = scopeThreadRef(
    EnvironmentId.make(key.slice(0, separator)),
    ThreadId.make(key.slice(separator + 1)),
  );
  return Atom.make((get) => {
    const quiet = get(environmentThreadDetails.quietThreadAtom(ref));
    if (quiet === null) return null;
    return get.once(environmentThreadDetails.threadAtom(ref))?.projection ?? null;
  }).pipe(Atom.setIdleTTL(0), Atom.withLabel(`mobile-thread-gallery-projection:${key}`));
});

function galleryThreadProjectionAtom(environmentId: EnvironmentId, threadId: ThreadId) {
  return galleryThreadProjectionAtomFamily(`${environmentId}\u0000${threadId}`);
}

function boundPreviewGallery(
  gallery: readonly FilePreviewItem[],
  selected: FilePreviewItem,
): readonly FilePreviewItem[] {
  if (Platform.OS !== "android" || gallery.length <= ANDROID_PREVIEW_GALLERY_LIMIT) {
    return gallery;
  }
  const selectedKey = filePreviewKey(selected);
  const selectedIndex = gallery.findIndex((entry) => filePreviewKey(entry) === selectedKey);
  if (selectedIndex < 0) {
    return gallery.slice(0, ANDROID_PREVIEW_GALLERY_LIMIT);
  }
  const maxStart = Math.max(0, gallery.length - ANDROID_PREVIEW_GALLERY_LIMIT);
  const start = Math.min(Math.max(0, selectedIndex - ANDROID_PREVIEW_GALLERY_BEFORE), maxStart);
  return gallery.slice(start, start + ANDROID_PREVIEW_GALLERY_LIMIT);
}

function isMatchingThreadRoute(
  route: { readonly name: string; readonly params?: object | undefined } | undefined,
  environmentId: EnvironmentId,
  threadId: ThreadId,
): boolean {
  if (route?.name !== "Thread" || route.params === undefined || route.params === null) {
    return false;
  }
  const params = route.params as {
    readonly environmentId?: unknown;
    readonly threadId?: unknown;
  };
  return params.environmentId === String(environmentId) && params.threadId === String(threadId);
}

type DocBadgeTone = {
  readonly bgDark: string;
  readonly borderDark: string;
  readonly textDark: string;
  readonly bgLight: string;
  readonly borderLight: string;
  readonly textLight: string;
};

const DOC_BADGE_TONES: Readonly<Record<string, DocBadgeTone>> = {
  rose: {
    bgDark: "rgba(244, 63, 94, 0.16)",
    borderDark: "rgba(244, 63, 94, 0.28)",
    textDark: "#FDA4AF",
    bgLight: "rgba(225, 29, 72, 0.10)",
    borderLight: "rgba(225, 29, 72, 0.22)",
    textLight: "#BE123C",
  },
  amber: {
    bgDark: "rgba(245, 158, 11, 0.16)",
    borderDark: "rgba(245, 158, 11, 0.28)",
    textDark: "#FCD34D",
    bgLight: "rgba(217, 119, 6, 0.10)",
    borderLight: "rgba(217, 119, 6, 0.22)",
    textLight: "#B45309",
  },
  sky: {
    bgDark: "rgba(56, 189, 248, 0.16)",
    borderDark: "rgba(56, 189, 248, 0.28)",
    textDark: "#7DD3FC",
    bgLight: "rgba(2, 132, 199, 0.10)",
    borderLight: "rgba(2, 132, 199, 0.22)",
    textLight: "#0369A1",
  },
  emerald: {
    bgDark: "rgba(16, 185, 129, 0.16)",
    borderDark: "rgba(16, 185, 129, 0.28)",
    textDark: "#6EE7B7",
    bgLight: "rgba(5, 150, 105, 0.10)",
    borderLight: "rgba(5, 150, 105, 0.22)",
    textLight: "#047857",
  },
  neutral: {
    bgDark: "rgba(148, 163, 184, 0.15)",
    borderDark: "rgba(148, 163, 184, 0.26)",
    textDark: "#CBD5E1",
    bgLight: "rgba(71, 85, 105, 0.08)",
    borderLight: "rgba(71, 85, 105, 0.18)",
    textLight: "#334155",
  },
};

function resolveInitialTab(value: string | undefined): ThreadGalleryTab {
  if (value === "docs" || value === "links" || value === "media") return value;
  return "media";
}

function formatCompactCount(count: number): string {
  return count > 99 ? "99+" : String(count);
}

function applySourceFilter<T extends ThreadGalleryItemBase>(
  items: readonly T[],
  selectedSources: ReadonlySet<ThreadGallerySource>,
): readonly T[] {
  return selectedSources.size === 0 ? items : filterThreadGalleryBySources(items, selectedSources);
}

function resolveDocBadgeTone(extension: string): DocBadgeTone {
  const normalized = extension.toLowerCase();
  if (normalized === "pdf") return DOC_BADGE_TONES.rose!;
  if (
    normalized === "ppt" ||
    normalized === "pptx" ||
    normalized === "odp" ||
    normalized === "key"
  ) {
    return DOC_BADGE_TONES.amber!;
  }
  if (
    normalized === "doc" ||
    normalized === "docx" ||
    normalized === "md" ||
    normalized === "markdown" ||
    normalized === "txt" ||
    normalized === "rtf" ||
    normalized === "odt"
  ) {
    return DOC_BADGE_TONES.sky!;
  }
  if (
    normalized === "csv" ||
    normalized === "tsv" ||
    normalized === "xls" ||
    normalized === "xlsx" ||
    normalized === "ods"
  ) {
    return DOC_BADGE_TONES.emerald!;
  }
  return DOC_BADGE_TONES.neutral!;
}

function formatShortItemDate(timestampMs: number, nowMs: number, locale: string): string | null {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return null;
  const itemDate = new Date(timestampMs);
  const sameYear = itemDate.getFullYear() === new Date(nowMs).getFullYear();
  try {
    return new Intl.DateTimeFormat(locale || undefined, {
      month: "short",
      day: "numeric",
      ...(sameYear ? {} : { year: "numeric" }),
    }).format(itemDate);
  } catch {
    return null;
  }
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function resolvePreviewItemForMedia(item: ThreadGalleryMediaItem): FilePreviewItem | null {
  if (item.previewSource !== null) return item.previewSource;
  if (item.mediaKind === "image" && item.directUri !== null) {
    return {
      kind: "image",
      uri: item.directUri,
      name: item.name,
      ...(item.mimeType ? { mimeType: item.mimeType } : {}),
    };
  }
  return null;
}

function SourceFilterPill(props: {
  readonly label: string;
  readonly count: number;
  readonly selected: boolean;
  readonly muted: boolean;
  readonly isDark: boolean;
  readonly accentPrimary: string;
  readonly onPress: () => void;
}) {
  const pillContent = (
    <View className="flex-row items-center gap-1.5">
      <Text
        numberOfLines={1}
        className={cn(
          "font-t3-medium text-xs leading-tight",
          props.selected
            ? "text-primary-foreground"
            : Platform.OS === "android"
              ? "text-foreground"
              : "text-foreground-secondary",
        )}
      >
        {props.label}
      </Text>
      {props.count > 0 ? (
        <Text
          numberOfLines={1}
          style={{ fontVariant: ["tabular-nums"] }}
          className={cn(
            "font-t3-medium text-xs leading-tight",
            props.selected ? "text-primary-foreground/85" : "text-foreground-muted",
          )}
        >
          {formatCompactCount(props.count)}
        </Text>
      ) : null}
    </View>
  );

  const surface =
    Platform.OS === "android" ? (
      <GlassSurface
        tuningGroup="controls"
        backdropChannel="wallpaper"
        forceNested={false}
        cornerRadius={999}
        tintColor={
          props.selected
            ? themeColorWithAlpha(props.accentPrimary, 0.88)
            : props.isDark
              ? "rgba(24, 30, 48, 0.42)"
              : "rgba(255, 255, 255, 0.66)"
        }
        fallbackColor={
          props.selected
            ? themeColorWithAlpha(props.accentPrimary, 0.92)
            : props.isDark
              ? "rgba(24, 28, 42, 0.72)"
              : "rgba(255, 255, 255, 0.86)"
        }
        rimColor={
          props.selected
            ? themeColorWithAlpha(props.accentPrimary, props.isDark ? 0.76 : 0.62)
            : props.isDark
              ? "rgba(255, 255, 255, 0.2)"
              : "rgba(17, 17, 20, 0.12)"
        }
        shadeColor={!props.selected && props.isDark ? "rgba(10, 13, 22, 0.4)" : undefined}
        blurRadius={12}
        refraction={0.22}
        shaderRimShine={0.18}
        className="min-h-9 items-center justify-center rounded-full px-3.5 py-1.5"
      >
        {pillContent}
      </GlassSurface>
    ) : (
      <View
        className={cn(
          "min-h-8 items-center justify-center rounded-full border px-3.5 py-1.5",
          props.selected ? "border-transparent bg-primary" : "border-border bg-grouped-card",
        )}
      >
        {pillContent}
      </View>
    );

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.count > 0 ? `${props.label} ${props.count}` : props.label}
      accessibilityState={{ selected: props.selected }}
      hitSlop={4}
      onPress={props.onPress}
      className={cn("active:opacity-75", props.muted && !props.selected && "opacity-55")}
    >
      {surface}
    </Pressable>
  );
}

function SectionHeaderRow(props: {
  readonly title: string;
  readonly count: number;
  readonly isDark: boolean;
}) {
  const shadow = androidWallpaperTextShadow(props.isDark);
  return (
    <View className="flex-row items-baseline justify-between px-1">
      <Text
        className="font-t3-semibold text-xs uppercase tracking-wider text-foreground-secondary android:text-foreground"
        style={shadow}
        numberOfLines={1}
      >
        {props.title}
      </Text>
      <Text
        className="font-t3-medium text-xs text-foreground-muted android:text-foreground-secondary"
        style={[{ fontVariant: ["tabular-nums"] }, shadow]}
      >
        {props.count}
      </Text>
    </View>
  );
}

function MediaSourceCornerBadge(props: { readonly label: string }) {
  return (
    <View
      pointerEvents="none"
      className="absolute left-1.5 top-1.5 rounded-full px-1.5 py-0.5"
      style={{ backgroundColor: "rgba(9, 12, 20, 0.68)" }}
    >
      <Text numberOfLines={1} className="font-t3-medium text-[10px] leading-tight text-white">
        {props.label}
      </Text>
    </View>
  );
}

function GalleryImageTile(props: {
  readonly item: ThreadGalleryMediaItem;
  readonly tileSize: number;
  readonly isDark: boolean;
  readonly badgeLabel: string | null;
  readonly menuActions: readonly MenuAction[];
  readonly onPress: () => void;
  readonly onMenuAction: (actionId: string) => void;
}) {
  const assetUrl = useImageAssetUrlState(
    props.item.imageResource?.environmentId ?? null,
    props.item.imageResource?.resource ?? null,
  );
  const uri =
    props.item.imageResource !== null
      ? assetUrl._tag === "Success"
        ? assetUrl.url
        : props.item.directUri
      : props.item.directUri;
  const cacheKey =
    props.item.imageResource !== null && assetUrl._tag === "Success"
      ? assetImageCacheKey(
          props.item.imageResource.environmentId,
          props.item.imageResource.resource,
          assetUrl.fileRevision,
        )
      : undefined;
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const unavailable =
    (props.item.imageResource !== null &&
      assetUrl._tag === "Failure" &&
      props.item.directUri === null) ||
    (uri !== null && failedUri === uri);
  const borderColor = props.isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(17, 17, 20, 0.08)";
  const fillColor = props.isDark ? "rgba(16, 20, 32, 0.68)" : "rgba(235, 239, 246, 0.85)";

  return (
    <Menu
      shouldOpenOnLongPress
      actions={[...props.menuActions]}
      onPressAction={({ nativeEvent }) => props.onMenuAction(nativeEvent.event)}
    >
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={props.item.name}
        onPress={props.onPress}
        className="active:opacity-80"
        style={{
          width: props.tileSize,
          height: props.tileSize,
          borderRadius: 12,
          overflow: "hidden",
          backgroundColor: fillColor,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor,
        }}
      >
        {uri !== null && !unavailable ? (
          <Image
            source={cacheKey !== undefined ? { uri, cacheKey } : { uri }}
            contentFit="cover"
            cachePolicy="memory-disk"
            transition={150}
            accessible={false}
            onError={() => setFailedUri(uri)}
            style={StyleSheet.absoluteFill}
          />
        ) : (
          <View className="flex-1 items-center justify-center px-2">
            <SymbolView
              name="photo"
              size={22}
              tintColorClassName={unavailable ? "accent-icon-subtle" : "accent-icon-muted"}
            />
          </View>
        )}
        {props.badgeLabel !== null ? <MediaSourceCornerBadge label={props.badgeLabel} /> : null}
      </Pressable>
    </Menu>
  );
}

function GalleryVideoTile(props: {
  readonly item: ThreadGalleryMediaItem;
  readonly tileSize: number;
  readonly isDark: boolean;
  readonly badgeLabel: string | null;
  readonly menuActions: readonly MenuAction[];
  readonly onPress: () => void;
  readonly onMenuAction: (actionId: string) => void;
}) {
  const borderColor = props.isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(17, 17, 20, 0.10)";
  const fillColor = props.isDark ? "rgba(13, 17, 28, 0.78)" : "rgba(30, 36, 52, 0.82)";

  return (
    <Menu
      shouldOpenOnLongPress
      actions={[...props.menuActions]}
      onPressAction={({ nativeEvent }) => props.onMenuAction(nativeEvent.event)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.item.name}
        onPress={props.onPress}
        className="active:opacity-80"
        style={{
          width: props.tileSize,
          height: props.tileSize,
          borderRadius: 12,
          overflow: "hidden",
          backgroundColor: fillColor,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor,
        }}
      >
        <View className="flex-1 items-center justify-center pb-3">
          <View
            className="size-10 items-center justify-center rounded-full"
            style={{
              backgroundColor: "rgba(255, 255, 255, 0.18)",
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: "rgba(255, 255, 255, 0.32)",
            }}
          >
            <SymbolView name="play.fill" size={16} tintColor="#FFFFFF" />
          </View>
        </View>
        <View
          pointerEvents="none"
          className="absolute inset-x-0 bottom-0 px-2 py-1"
          style={{ backgroundColor: "rgba(6, 9, 16, 0.62)" }}
        >
          <Text
            numberOfLines={1}
            ellipsizeMode="middle"
            className="font-t3-medium text-[11px] leading-tight text-white"
          >
            {props.item.name}
          </Text>
        </View>
        {props.badgeLabel !== null ? <MediaSourceCornerBadge label={props.badgeLabel} /> : null}
      </Pressable>
    </Menu>
  );
}

function DocExtensionBadge(props: { readonly extension: string; readonly isDark: boolean }) {
  const tone = resolveDocBadgeTone(props.extension);
  const label = props.extension.trim().toUpperCase();
  const showText = label.length > 0 && label.length <= 4;
  return (
    <View
      className="size-10 items-center justify-center rounded-xl"
      style={{
        backgroundColor: props.isDark ? tone.bgDark : tone.bgLight,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: props.isDark ? tone.borderDark : tone.borderLight,
      }}
    >
      {showText ? (
        <Text
          numberOfLines={1}
          className="font-t3-bold text-[11px] tracking-tight"
          style={{ color: props.isDark ? tone.textDark : tone.textLight }}
        >
          {label}
        </Text>
      ) : (
        <SymbolView
          name="doc.text"
          size={18}
          tintColor={props.isDark ? tone.textDark : tone.textLight}
        />
      )}
    </View>
  );
}

function VideoPreviewOverlayModal(props: {
  readonly item: ThreadGalleryMediaItem | null;
  readonly onClose: () => void;
  readonly onOpenFile: (path: string) => void;
  readonly onJumpToMessage: (messageId: MessageId) => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const item = props.item;
  if (item === null || item.videoSource === null) return null;

  const originalActionsSource = item.videoSource.actionsSource;
  const openableFilePath =
    originalActionsSource &&
    "environmentId" in originalActionsSource &&
    originalActionsSource.threadId !== undefined &&
    originalActionsSource.reference?.kind === "file"
      ? (originalActionsSource.reference.relativePath ?? originalActionsSource.reference.path)
      : null;

  // Omit threadId from the inner video menu so "Open in file viewer" routes through this modal's
  // close-first button instead of pushing ThreadFile behind the open Modal.
  let modalVideoSource: MediaVideoPreviewSource = item.videoSource;
  if (
    originalActionsSource &&
    "environmentId" in originalActionsSource &&
    originalActionsSource.threadId !== undefined
  ) {
    const { threadId: _omittedThreadId, ...restActionsSource } = originalActionsSource;
    modalVideoSource = {
      ...item.videoSource,
      actionsSource: restActionsSource,
    };
  }

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={props.onClose}
    >
      <View
        className="flex-1 justify-between"
        style={{
          backgroundColor: "rgba(5, 8, 15, 0.92)",
          paddingTop: insets.top + 8,
          paddingBottom: Math.max(insets.bottom, 20) + 12,
        }}
      >
        <View className="flex-row items-center gap-3 px-4 py-2">
          <View className="min-w-0 flex-1">
            <Text
              numberOfLines={1}
              ellipsizeMode="middle"
              className="font-t3-semibold text-base text-white"
            >
              {item.name}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Close video`}
            onPress={props.onClose}
            hitSlop={8}
            className="size-10 items-center justify-center rounded-full active:opacity-70"
            style={{
              backgroundColor: "rgba(255, 255, 255, 0.14)",
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: "rgba(255, 255, 255, 0.24)",
            }}
          >
            <SymbolView name="xmark" size={17} tintColor="#FFFFFF" />
          </Pressable>
        </View>

        <View className="w-full items-center px-4">
          <ThreadMarkdownVideo source={modalVideoSource} thumbnailVisible borderRadius={16} />
        </View>

        <View className="min-h-12 flex-row flex-wrap items-center justify-center gap-2.5 px-4">
          {openableFilePath !== null ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Open in file viewer`}
              onPress={() => {
                props.onClose();
                props.onOpenFile(openableFilePath);
              }}
              className="flex-row items-center gap-2 rounded-full px-4 py-2.5 active:opacity-75"
              style={{
                backgroundColor: "rgba(255, 255, 255, 0.14)",
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: "rgba(255, 255, 255, 0.22)",
              }}
            >
              <SymbolView name="doc.text" size={15} tintColor="#FFFFFF" />
              <Text className="font-t3-medium text-sm text-white">{gt`Open in file viewer`}</Text>
            </Pressable>
          ) : null}
          {item.messageId !== null ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Jump to message`}
              onPress={() => {
                const targetMessageId = item.messageId;
                props.onClose();
                if (targetMessageId !== null) props.onJumpToMessage(targetMessageId);
              }}
              className="flex-row items-center gap-2 rounded-full px-4 py-2.5 active:opacity-75"
              style={{
                backgroundColor: "rgba(255, 255, 255, 0.14)",
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: "rgba(255, 255, 255, 0.22)",
              }}
            >
              <SymbolView name="text.bubble" size={15} tintColor="#FFFFFF" />
              <Text className="font-t3-medium text-sm text-white">{gt`Jump to message`}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

export function ThreadMediaGalleryScreen(props: StaticScreenProps<ThreadMediaGalleryRouteParams>) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const accentPrimary = themeVariables?.["--color-primary"] ?? (isDark ? "#6E9BFF" : "#2F6BFF");

  const environmentId = EnvironmentId.make(props.route.params.environmentId);
  const threadId = ThreadId.make(props.route.params.threadId);
  const threadRef = useMemo(
    () => scopeThreadRef(environmentId, threadId),
    [environmentId, threadId],
  );
  const projection = useAtomValue(galleryThreadProjectionAtom(environmentId, threadId));
  const detailStatus = useAtomValue(environmentThreadDetails.statusAtom(threadRef));
  const detailErrorOption = useAtomValue(environmentThreadDetails.errorOptionAtom(threadRef));
  const { isReady: connectionReady, connection } = useEnvironmentConnection(environmentId);
  const retryEnvironment = useRetryEnvironment();
  const threadShell = useThreadShell(threadRef);
  const threadHistory = useAtomValue(environmentThreadDetails.historyAtom(threadRef));
  const worktreePath = useAtomValue(environmentThreadDetails.worktreePathAtom(threadRef));
  const projectId = projection?.thread.projectId ?? threadShell?.projectId ?? null;
  const project = useProject(projectId !== null ? { environmentId, projectId } : null);
  const workspaceRoot = worktreePath ?? threadShell?.worktreePath ?? project?.workspaceRoot ?? null;
  const threadTitle = projection?.thread.title ?? threadShell?.title ?? null;

  const loadEarlierHistory = useAtomCommand(threadEnvironment.loadEarlierHistory, {
    label: "load earlier thread history",
    reportFailure: false,
  });
  const refreshThread = useAtomCommand(threadEnvironment.refreshThread, {
    label: "refresh thread",
    reportFailure: false,
  });

  const [activeTab, setActiveTab] = useState<ThreadGalleryTab>(() =>
    resolveInitialTab(props.route.params.initialTab),
  );
  const [selectedSources, setSelectedSources] = useState<ReadonlySet<ThreadGallerySource>>(
    () => new Set(),
  );
  const [nowMs] = useState(() => Date.now());
  const [measuredGridWidth, setMeasuredGridWidth] = useState(0);
  const [previewImage, setPreviewImage] = useState<FilePreviewSource | null>(null);
  const [activeVideo, setActiveVideo] = useState<ThreadGalleryMediaItem | null>(null);
  const [retryingLoad, setRetryingLoad] = useState(false);
  const [loadEarlierError, setLoadEarlierError] = useState<string | null>(null);

  const gallery = useMemo<ThreadGalleryCollection>(() => {
    if (projection === null) return EMPTY_GALLERY;
    return extractThreadGallery({
      projection,
      environmentId,
      threadId,
      workspaceRoot,
    });
  }, [projection, environmentId, threadId, workspaceRoot]);

  const currentTabRawItems =
    activeTab === "media" ? gallery.media : activeTab === "docs" ? gallery.docs : gallery.links;
  const sourceCounts = useMemo(
    () => countThreadGallerySources(currentTabRawItems),
    [currentTabRawItems],
  );

  const filteredMedia = useMemo(
    () => applySourceFilter(gallery.media, selectedSources),
    [gallery.media, selectedSources],
  );
  const filteredDocs = useMemo(
    () => applySourceFilter(gallery.docs, selectedSources),
    [gallery.docs, selectedSources],
  );
  const filteredLinks = useMemo(
    () => applySourceFilter(gallery.links, selectedSources),
    [gallery.links, selectedSources],
  );

  const mediaSections = useMemo<readonly ThreadGalleryTimeSection<ThreadGalleryMediaItem>[]>(
    () => groupThreadGalleryItemsByTime(filteredMedia, { nowMs, locale, resolve: messages }),
    [filteredMedia, nowMs, locale, messages],
  );
  const docSections = useMemo<readonly ThreadGalleryTimeSection<ThreadGalleryDocItem>[]>(
    () => groupThreadGalleryItemsByTime(filteredDocs, { nowMs, locale, resolve: messages }),
    [filteredDocs, nowMs, locale, messages],
  );
  const linkSections = useMemo<readonly ThreadGalleryTimeSection<ThreadGalleryLinkItem>[]>(
    () => groupThreadGalleryItemsByTime(filteredLinks, { nowMs, locale, resolve: messages }),
    [filteredLinks, nowMs, locale, messages],
  );

  const filteredImageGallery = useMemo<readonly FilePreviewItem[]>(() => {
    const items: FilePreviewItem[] = [];
    for (const item of filteredMedia) {
      if (item.mediaKind !== "image") continue;
      const preview = resolvePreviewItemForMedia(item);
      if (preview !== null) items.push(preview);
    }
    return items;
  }, [filteredMedia]);

  const hasMixedMediaSources = useMemo(() => {
    const seen = new Set<ThreadGallerySource>();
    for (const item of filteredMedia) {
      seen.add(item.primarySource);
      if (seen.size > 1) return true;
    }
    return false;
  }, [filteredMedia]);

  const effectiveGridWidth =
    measuredGridWidth > 0
      ? measuredGridWidth
      : Math.max(windowWidth - GRID_HORIZONTAL_PADDING * 2, 288);
  const columns = effectiveGridWidth >= 820 ? 5 : effectiveGridWidth >= 540 ? 4 : 3;
  const tileSize = Math.max(
    64,
    Math.floor((effectiveGridWidth - GRID_GAP * (columns - 1)) / columns),
  );

  const handleBack = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
      return;
    }
    navigation.dispatch(
      StackActions.replace("Thread", {
        environmentId: String(environmentId),
        threadId: String(threadId),
      }),
    );
  };

  const handleJumpToMessage = (messageId: MessageId) => {
    requestThreadMessageJump(scopedThreadKey(environmentId, threadId), messageId);
    const state = navigation.getState();
    const previousRoute =
      state !== undefined && state.index > 0 ? state.routes[state.index - 1] : undefined;
    if (navigation.canGoBack() && isMatchingThreadRoute(previousRoute, environmentId, threadId)) {
      navigation.goBack();
      return;
    }
    navigation.dispatch(
      StackActions.replace("Thread", {
        environmentId: String(environmentId),
        threadId: String(threadId),
      }),
    );
  };

  const handleOpenExternalUrl = (url: string) => {
    if (!isSafeHttpUrl(url)) {
      Dialog.alert(gt`Could not open link`, gt`Only web links can be opened from the gallery.`);
      return;
    }
    void Linking.openURL(url).catch(() => {
      Dialog.alert(gt`Could not open link`, gt`The link could not be opened on this device.`);
    });
  };

  const handleOpenWorkspaceFile = (path: string, line?: number) => {
    navigation.navigate("ThreadFile", {
      environmentId: String(environmentId),
      threadId: String(threadId),
      path: fileRoutePathSegments(path),
      ...(line !== undefined ? { line: String(line) } : {}),
    });
  };

  const handleOpenMedia = (item: ThreadGalleryMediaItem) => {
    if (item.mediaKind === "video") {
      if (item.videoSource !== null) {
        setActiveVideo(item);
      } else if (item.directUri !== null) {
        handleOpenExternalUrl(item.directUri);
      }
      return;
    }
    const preview = resolvePreviewItemForMedia(item);
    if (preview === null) return;
    setPreviewImage({
      ...preview,
      gallery: boundPreviewGallery(filteredImageGallery, preview),
    });
  };

  const handleOpenDoc = (item: ThreadGalleryDocItem) => {
    const { target } = item;
    if (target.kind === "attachment") {
      navigation.navigate("ThreadAttachment", {
        environmentId: String(target.environmentId),
        threadId: String(target.threadId),
        attachmentId: target.attachmentId,
        name: target.name,
        mimeType: target.mimeType,
        sizeBytes: String(target.sizeBytes),
      });
      return;
    }
    if (target.kind === "workspace-file") {
      handleOpenWorkspaceFile(target.path, target.line);
      return;
    }
    handleOpenExternalUrl(target.url);
  };

  const handleRetryLoad = () => {
    if (retryingLoad) return;
    setRetryingLoad(true);
    const phase = connection?.phase;
    const retryPromise =
      phase !== "connected" && phase !== "connecting" && phase !== "reconnecting"
        ? Promise.resolve(retryEnvironment(environmentId))
        : Promise.resolve();
    void retryPromise
      .then(() =>
        refreshThread({
          environmentId,
          input: { threadId },
        }),
      )
      .catch(() => undefined)
      .finally(() => {
        setRetryingLoad(false);
      });
  };

  const handleLoadEarlier = async () => {
    if (threadHistory.loading) return;
    setLoadEarlierError(null);
    const result = await loadEarlierHistory({
      environmentId,
      input: { threadId },
    });
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return;
      const failure = squashAtomCommandFailure(result);
      const message =
        errorDisplayMessage(failure, messages) || gt`Could not load earlier messages.`;
      setLoadEarlierError(message);
      Dialog.alert(gt`Could not load earlier messages`, message);
      return;
    }
    if (result.value._tag === "error") {
      const message = result.value.message || gt`Could not load earlier messages.`;
      setLoadEarlierError(message);
      Dialog.alert(gt`Could not load earlier messages`, message);
    }
  };

  const handleSelectAllSources = () => {
    if (selectedSources.size === 0) return;
    void Haptics.selectionAsync().catch(() => undefined);
    setSelectedSources(new Set());
  };

  const handleToggleSource = (source: ThreadGallerySource) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setSelectedSources((current) => {
      const next = new Set(current);
      if (next.has(source)) next.delete(source);
      else next.add(source);
      return next;
    });
  };

  const sourceFilterLabel = (source: ThreadGallerySource): string => {
    switch (source) {
      case "user":
        return gt({ context: "media gallery source filter" })`You`;
      case "final":
        return gt({ context: "media gallery source filter" })`Final`;
      case "intermediate":
        return gt({ context: "media gallery source filter" })`Steps`;
      case "thinking":
        return gt({ context: "media gallery source filter" })`Thinking`;
    }
  };

  const sourceCornerBadgeLabel = (source: ThreadGallerySource): string => {
    switch (source) {
      case "user":
        return gt({ context: "media gallery compact corner badge" })`You`;
      case "final":
        return gt({ context: "media gallery compact corner badge" })`Final`;
      case "intermediate":
        return gt({ context: "media gallery compact corner badge" })`Step`;
      case "thinking":
        return gt({ context: "media gallery compact corner badge" })`Think`;
    }
  };

  const tabOptions = [
    {
      value: "media" as const,
      label:
        gallery.media.length > 0
          ? gt({
              context: "media gallery tab with count",
            })`Media ${{ count: formatCompactCount(gallery.media.length) }}`
          : gt({ context: "media gallery tab" })`Media`,
      accessibilityLabel: gt`Media, ${{ count: gallery.media.length }}`,
    },
    {
      value: "docs" as const,
      label:
        gallery.docs.length > 0
          ? gt({
              context: "media gallery tab with count",
            })`Docs ${{ count: formatCompactCount(gallery.docs.length) }}`
          : gt({ context: "media gallery tab" })`Docs`,
      accessibilityLabel: gt`Docs, ${{ count: gallery.docs.length }}`,
    },
    {
      value: "links" as const,
      label:
        gallery.links.length > 0
          ? gt({
              context: "media gallery tab with count",
            })`Links ${{ count: formatCompactCount(gallery.links.length) }}`
          : gt({ context: "media gallery tab" })`Links`,
      accessibilityLabel: gt`Links, ${{ count: gallery.links.length }}`,
    },
  ];

  const activeFilteredCount =
    activeTab === "media"
      ? filteredMedia.length
      : activeTab === "docs"
        ? filteredDocs.length
        : filteredLinks.length;
  const dividerColor = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(17, 17, 20, 0.08)";

  const historyErrorMessage =
    threadHistory.error !== null
      ? threadErrorText(threadHistory.error, messages)
      : loadEarlierError;
  const offlineUncached =
    connectionReady &&
    detailStatus === "empty" &&
    (connection === null ||
      (connection.phase !== "connected" &&
        connection.phase !== "connecting" &&
        connection.phase !== "reconnecting"));

  const renderEmptyState = () => {
    if (projection === null) {
      if (detailStatus === "deleted") {
        return (
          <View className="px-4 pt-2">
            <PickerGlassCard className="items-center gap-2.5 rounded-[24px] px-6 py-8">
              <View
                className="mb-1 size-11 items-center justify-center rounded-2xl"
                style={{
                  backgroundColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(17, 17, 20, 0.06)",
                }}
              >
                <SymbolView
                  name="exclamationmark.triangle"
                  size={20}
                  tintColorClassName="accent-icon-muted"
                />
              </View>
              <Text className="text-center font-t3-semibold text-base text-foreground">
                {gt`Thread unavailable`}
              </Text>
              <Text className="text-center text-sm leading-normal text-foreground-muted">
                {gt`This thread was deleted.`}
              </Text>
              <View className="mt-2">
                <Button label={gt`Go back`} tone="secondary" size="compact" onPress={handleBack} />
              </View>
            </PickerGlassCard>
          </View>
        );
      }

      if (Option.isSome(detailErrorOption) || offlineUncached) {
        const errorTitle = Option.isSome(detailErrorOption)
          ? gt`Could not load thread`
          : gt`Thread unavailable offline`;
        const errorDetail = Option.isSome(detailErrorOption)
          ? threadErrorText(detailErrorOption.value, messages)
          : gt`Reconnect to this environment to load media, documents, and links from this thread.`;
        return (
          <View className="px-4 pt-2">
            <PickerGlassCard className="items-center gap-2.5 rounded-[24px] px-6 py-8">
              <View
                className="mb-1 size-11 items-center justify-center rounded-2xl"
                style={{
                  backgroundColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(17, 17, 20, 0.06)",
                }}
              >
                <SymbolView
                  name="exclamationmark.triangle"
                  size={20}
                  tintColorClassName="accent-icon-muted"
                />
              </View>
              <Text className="text-center font-t3-semibold text-base text-foreground">
                {errorTitle}
              </Text>
              <Text className="text-center text-sm leading-normal text-foreground-muted">
                {errorDetail}
              </Text>
              <View className="mt-2">
                <Button
                  label={gt`Try again`}
                  tone="secondary"
                  size="compact"
                  loading={retryingLoad}
                  onPress={() => void handleRetryLoad()}
                />
              </View>
            </PickerGlassCard>
          </View>
        );
      }

      return (
        <View className="px-4 pt-2">
          <PickerGlassCard className="items-center gap-3 rounded-[24px] px-6 py-8">
            <AppActivityIndicator colorClassName="accent-icon-muted" />
            <Text className="text-center font-t3-medium text-sm text-foreground-muted">
              {gt`Loading thread items…`}
            </Text>
          </PickerGlassCard>
        </View>
      );
    }

    const iconName: AppSymbolName =
      activeTab === "media" ? "photo" : activeTab === "docs" ? "doc.text" : "link";

    if (currentTabRawItems.length > 0 && activeFilteredCount === 0) {
      return (
        <View className="px-4 pt-2">
          <PickerGlassCard className="items-center gap-2.5 rounded-[24px] px-6 py-8">
            <View
              className="mb-1 size-11 items-center justify-center rounded-2xl"
              style={{
                backgroundColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(17, 17, 20, 0.06)",
              }}
            >
              <SymbolView name={iconName} size={20} tintColorClassName="accent-icon-muted" />
            </View>
            <Text className="text-center font-t3-semibold text-base text-foreground">
              {gt`No matching items`}
            </Text>
            <Text className="text-center text-sm leading-normal text-foreground-muted">
              {gt`None of the selected sources appear in this tab.`}
            </Text>
            <View className="mt-2">
              <Button
                label={gt`Show all sources`}
                tone="secondary"
                size="compact"
                onPress={handleSelectAllSources}
              />
            </View>
          </PickerGlassCard>
        </View>
      );
    }

    const emptyTitle =
      activeTab === "media"
        ? gt`No media yet`
        : activeTab === "docs"
          ? gt`No documents yet`
          : gt`No links yet`;
    const emptySubtitle =
      activeTab === "media"
        ? threadHistory.hasMoreHistory
          ? gt`Photos and videos shared in this thread appear here. Load earlier messages to scan older history.`
          : gt`Photos and videos shared in this thread appear here.`
        : activeTab === "docs"
          ? threadHistory.hasMoreHistory
            ? gt`Files and documents attached or referenced in this thread appear here. Load earlier messages to scan older history.`
            : gt`Files and documents attached or referenced in this thread appear here.`
          : threadHistory.hasMoreHistory
            ? gt`Links shared or referenced in this thread appear here. Load earlier messages to scan older history.`
            : gt`Links shared or referenced in this thread appear here.`;

    return (
      <View className="px-4 pt-2">
        <PickerGlassCard className="items-center gap-2.5 rounded-[24px] px-6 py-8">
          <View
            className="mb-1 size-11 items-center justify-center rounded-2xl"
            style={{
              backgroundColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(17, 17, 20, 0.06)",
            }}
          >
            <SymbolView name={iconName} size={20} tintColorClassName="accent-icon-muted" />
          </View>
          <Text className="text-center font-t3-semibold text-base text-foreground">
            {emptyTitle}
          </Text>
          <Text className="text-center text-sm leading-normal text-foreground-muted">
            {emptySubtitle}
          </Text>
        </PickerGlassCard>
      </View>
    );
  };

  return (
    <View collapsable={false} className="flex-1 bg-sheet android:bg-transparent">
      <AppBar
        title={gt`Media, links & docs`}
        subtitle={threadTitle ?? undefined}
        onBack={handleBack}
        hideBottomBorder
      />

      <ScreenContent>
        <ScreenScrollView
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerStyle={{
            gap: 14,
            paddingTop: Platform.OS === "android" ? 12 : 8,
            paddingBottom: Math.max(insets.bottom, 20) + 24,
          }}
        >
          <View
            className="px-4"
            onLayout={(event) => {
              const nextWidth =
                Math.floor(event.nativeEvent.layout.width) - GRID_HORIZONTAL_PADDING * 2;
              if (nextWidth > 0 && Math.abs(nextWidth - measuredGridWidth) > 1) {
                setMeasuredGridWidth(nextWidth);
              }
            }}
          >
            <SegmentedControl
              variant="standalone"
              role="tab"
              options={tabOptions}
              selected={activeTab}
              onSelect={(tab) => {
                if (tab === activeTab) return;
                void Haptics.selectionAsync().catch(() => undefined);
                setActiveTab(tab);
              }}
            />
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}
          >
            <SourceFilterPill
              label={gt({ context: "media gallery source filter" })`All`}
              count={currentTabRawItems.length}
              selected={selectedSources.size === 0}
              muted={false}
              isDark={isDark}
              accentPrimary={accentPrimary}
              onPress={handleSelectAllSources}
            />
            {THREAD_GALLERY_SOURCES.map((source) => {
              const count = sourceCounts[source];
              return (
                <SourceFilterPill
                  key={source}
                  label={sourceFilterLabel(source)}
                  count={count}
                  selected={selectedSources.has(source)}
                  muted={count === 0}
                  isDark={isDark}
                  accentPrimary={accentPrimary}
                  onPress={() => handleToggleSource(source)}
                />
              );
            })}
          </ScrollView>

          {activeFilteredCount === 0 ? (
            renderEmptyState()
          ) : activeTab === "media" ? (
            <View
              className="gap-5 px-4"
              onLayout={(event) => {
                const nextWidth =
                  Math.floor(event.nativeEvent.layout.width) - GRID_HORIZONTAL_PADDING * 2;
                if (nextWidth > 0 && Math.abs(nextWidth - measuredGridWidth) > 1) {
                  setMeasuredGridWidth(nextWidth);
                }
              }}
            >
              {mediaSections.map((section) => (
                <View key={section.key} className="gap-2.5">
                  <SectionHeaderRow
                    title={section.title}
                    count={section.items.length}
                    isDark={isDark}
                  />
                  <View className="flex-row flex-wrap" style={{ gap: GRID_GAP }}>
                    {section.items.map((item) => {
                      const showBadge =
                        item.primarySource !== "final" ||
                        (selectedSources.size === 0 && hasMixedMediaSources);
                      const badgeLabel = showBadge
                        ? sourceCornerBadgeLabel(item.primarySource)
                        : null;
                      const menuActions: MenuAction[] = [
                        {
                          id: "open",
                          title: gt`Open preview`,
                          image: "eye",
                        },
                        ...(item.messageId !== null
                          ? [
                              {
                                id: "jump",
                                title: gt`Jump to message`,
                                image: "text.bubble",
                              },
                            ]
                          : []),
                      ];
                      const handleMenuAction = (actionId: string) => {
                        if (actionId === "open") {
                          handleOpenMedia(item);
                        } else if (actionId === "jump" && item.messageId !== null) {
                          handleJumpToMessage(item.messageId);
                        }
                      };
                      return item.mediaKind === "video" ? (
                        <GalleryVideoTile
                          key={item.id}
                          item={item}
                          tileSize={tileSize}
                          isDark={isDark}
                          badgeLabel={badgeLabel}
                          menuActions={menuActions}
                          onPress={() => handleOpenMedia(item)}
                          onMenuAction={handleMenuAction}
                        />
                      ) : (
                        <GalleryImageTile
                          key={item.id}
                          item={item}
                          tileSize={tileSize}
                          isDark={isDark}
                          badgeLabel={badgeLabel}
                          menuActions={menuActions}
                          onPress={() => handleOpenMedia(item)}
                          onMenuAction={handleMenuAction}
                        />
                      );
                    })}
                  </View>
                </View>
              ))}
            </View>
          ) : activeTab === "docs" ? (
            <View className="gap-5 px-4">
              {docSections.map((section) => (
                <View key={section.key} className="gap-2.5">
                  <SectionHeaderRow
                    title={section.title}
                    count={section.items.length}
                    isDark={isDark}
                  />
                  <PickerGlassCard cornerRadius={22}>
                    {section.items.map((item, index) => {
                      const shortDate = formatShortItemDate(item.timestampMs, nowMs, locale);
                      const metaLine = [
                        item.subtitle,
                        sourceFilterLabel(item.primarySource),
                        shortDate,
                      ]
                        .filter((part): part is string => Boolean(part && part.trim().length > 0))
                        .join(" · ");
                      const copyTitle =
                        item.target.kind === "external-doc"
                          ? gt`Copy link`
                          : item.target.kind === "workspace-file"
                            ? gt`Copy path`
                            : gt`Copy filename`;
                      const menuActions: MenuAction[] = [
                        {
                          id: "open",
                          title: gt({ context: "verb, opens a document" })`Open`,
                          image: "doc.text",
                        },
                        {
                          id: "copy",
                          title: copyTitle,
                          image: item.target.kind === "external-doc" ? "link" : "doc.on.doc",
                        },
                        ...(item.messageId !== null
                          ? [
                              {
                                id: "jump",
                                title: gt`Jump to message`,
                                image: "text.bubble",
                              },
                            ]
                          : []),
                      ];
                      return (
                        <View
                          key={item.id}
                          style={
                            index > 0
                              ? {
                                  borderTopWidth: StyleSheet.hairlineWidth,
                                  borderTopColor: dividerColor,
                                }
                              : undefined
                          }
                        >
                          <Menu
                            shouldOpenOnLongPress
                            actions={menuActions}
                            onPressAction={({ nativeEvent }) => {
                              if (nativeEvent.event === "open") {
                                handleOpenDoc(item);
                              } else if (nativeEvent.event === "copy") {
                                if (item.target.kind === "workspace-file") {
                                  copyTextWithHaptic(item.target.path, { target: "file path" });
                                } else if (item.target.kind === "external-doc") {
                                  copyTextWithHaptic(item.target.url, { target: "link" });
                                } else {
                                  copyTextWithHaptic(item.target.name, { target: "filename" });
                                }
                              } else if (nativeEvent.event === "jump" && item.messageId !== null) {
                                handleJumpToMessage(item.messageId);
                              }
                            }}
                          >
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={item.name}
                              onPress={() => handleOpenDoc(item)}
                              className="flex-row items-center gap-3 px-4 py-3 active:bg-subtle"
                            >
                              <DocExtensionBadge extension={item.extension} isDark={isDark} />
                              <View className="min-w-0 flex-1 gap-0.5">
                                <Text
                                  numberOfLines={1}
                                  ellipsizeMode="middle"
                                  className="font-t3-semibold text-sm text-foreground"
                                >
                                  {item.name}
                                </Text>
                                <Text
                                  numberOfLines={1}
                                  ellipsizeMode="middle"
                                  className="text-xs text-foreground-muted"
                                >
                                  {metaLine}
                                </Text>
                              </View>
                              <SymbolView
                                name="chevron.right"
                                size={14}
                                tintColorClassName="accent-chevron"
                              />
                            </Pressable>
                          </Menu>
                        </View>
                      );
                    })}
                  </PickerGlassCard>
                </View>
              ))}
            </View>
          ) : (
            <View className="gap-5 px-4">
              {linkSections.map((section) => (
                <View key={section.key} className="gap-2.5">
                  <SectionHeaderRow
                    title={section.title}
                    count={section.items.length}
                    isDark={isDark}
                  />
                  <PickerGlassCard cornerRadius={22}>
                    {section.items.map((item, index) => {
                      const shortDate = formatShortItemDate(item.timestampMs, nowMs, locale);
                      const metaLine = [item.host, sourceFilterLabel(item.primarySource), shortDate]
                        .filter((part): part is string => Boolean(part && part.trim().length > 0))
                        .join(" · ");
                      const menuActions: MenuAction[] = [
                        {
                          id: "open",
                          title: gt`Open link`,
                          image: "arrow.up.right",
                        },
                        {
                          id: "copy",
                          title: gt`Copy link`,
                          image: "doc.on.doc",
                        },
                        ...(item.messageId !== null
                          ? [
                              {
                                id: "jump",
                                title: gt`Jump to message`,
                                image: "text.bubble",
                              },
                            ]
                          : []),
                      ];
                      return (
                        <View
                          key={item.id}
                          style={
                            index > 0
                              ? {
                                  borderTopWidth: StyleSheet.hairlineWidth,
                                  borderTopColor: dividerColor,
                                }
                              : undefined
                          }
                        >
                          <Menu
                            shouldOpenOnLongPress
                            actions={menuActions}
                            onPressAction={({ nativeEvent }) => {
                              if (nativeEvent.event === "open") {
                                handleOpenExternalUrl(item.url);
                              } else if (nativeEvent.event === "copy") {
                                copyTextWithHaptic(item.url, { target: "link" });
                              } else if (nativeEvent.event === "jump" && item.messageId !== null) {
                                handleJumpToMessage(item.messageId);
                              }
                            }}
                          >
                            <Pressable
                              accessibilityRole="link"
                              accessibilityLabel={item.title}
                              onPress={() => handleOpenExternalUrl(item.url)}
                              className="flex-row items-center gap-3 px-4 py-3 active:bg-subtle"
                            >
                              <View
                                className="items-center justify-center rounded-xl"
                                style={{
                                  width: 38,
                                  height: 38,
                                  backgroundColor: isDark
                                    ? "rgba(255, 255, 255, 0.08)"
                                    : "rgba(17, 17, 20, 0.06)",
                                  borderWidth: StyleSheet.hairlineWidth,
                                  borderColor: isDark
                                    ? "rgba(255, 255, 255, 0.14)"
                                    : "rgba(17, 17, 20, 0.10)",
                                }}
                              >
                                <SymbolView
                                  name="link"
                                  size={17}
                                  tintColorClassName="accent-foreground-secondary"
                                />
                              </View>
                              <View className="min-w-0 flex-1 gap-0.5">
                                <Text
                                  numberOfLines={2}
                                  className="font-t3-semibold text-sm leading-snug text-foreground"
                                >
                                  {item.title}
                                </Text>
                                <Text numberOfLines={1} className="text-xs text-foreground-muted">
                                  {metaLine}
                                </Text>
                                <Text
                                  numberOfLines={1}
                                  ellipsizeMode="middle"
                                  className="text-xs text-foreground-secondary"
                                >
                                  {item.url}
                                </Text>
                              </View>
                              <SymbolView
                                name="arrow.up.right"
                                size={14}
                                tintColorClassName="accent-chevron"
                              />
                            </Pressable>
                          </Menu>
                        </View>
                      );
                    })}
                  </PickerGlassCard>
                </View>
              ))}
            </View>
          )}

          {threadHistory.hasMoreHistory ? (
            <View className="items-center gap-2 px-4 pt-2">
              <PickerGlassCard cornerRadius={999}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Load earlier messages`}
                  accessibilityState={{
                    busy: threadHistory.loading,
                    disabled: threadHistory.loading,
                  }}
                  disabled={threadHistory.loading}
                  onPress={() => void handleLoadEarlier()}
                  className="min-h-11 flex-row items-center justify-center gap-2 px-5 py-2.5 active:opacity-75 disabled:opacity-60"
                >
                  {threadHistory.loading ? (
                    <AppActivityIndicator size="small" colorClassName="accent-foreground-muted" />
                  ) : (
                    <SymbolView
                      name="arrow.clockwise"
                      size={15}
                      tintColorClassName="accent-foreground-secondary"
                    />
                  )}
                  <Text className="font-t3-medium text-sm text-foreground">
                    {threadHistory.loading
                      ? gt`Loading earlier messages…`
                      : gt`Load earlier messages`}
                  </Text>
                </Pressable>
              </PickerGlassCard>
              {historyErrorMessage !== null ? (
                <Text
                  accessibilityRole="alert"
                  className="px-4 text-center text-xs text-danger-foreground"
                >
                  {historyErrorMessage}
                </Text>
              ) : null}
            </View>
          ) : historyErrorMessage !== null ? (
            <Text
              accessibilityRole="alert"
              className="px-6 text-center text-xs text-danger-foreground"
            >
              {historyErrorMessage}
            </Text>
          ) : null}
        </ScreenScrollView>
      </ScreenContent>

      <FilePreviewModal source={previewImage} onRequestClose={() => setPreviewImage(null)} />
      <VideoPreviewOverlayModal
        item={activeVideo}
        onClose={() => setActiveVideo(null)}
        onOpenFile={handleOpenWorkspaceFile}
        onJumpToMessage={handleJumpToMessage}
      />
    </View>
  );
}
