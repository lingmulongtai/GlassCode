import { useAtomValue } from "@effect/atom-react";
import { LegendList } from "@legendapp/list/react-native";
import type { MenuAction } from "@react-native-menu/menu";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { threadErrorText } from "@t3tools/client-runtime/state/threads";
import { EnvironmentId, ThreadId, type MessageId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { useGT, useMessages } from "gt-react-native";
import { memo, use, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar, type AppBarAction } from "../../components/ui/AppBar";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import {
  FilePreviewModal,
  type FilePreviewItem,
  type FilePreviewSource,
} from "../../components/ui/FilePreviewModal";
import { ANDROID_DARK_FLOATING_GLASS_SHADE, GlassSurface } from "../../components/ui/GlassSurface";
import {
  GlassHeaderOverlayHostedContext,
  GlassHeaderTopInsetContext,
  useGlassHeaderTopInset,
  useHasHostedGlassHeaderOverlay,
} from "../../components/ui/GlassHeaderOverlayContext";
import { Menu } from "../../components/ui/Menu";
import { PresentationSource } from "../../components/ui/NativePresentation";
import { androidWallpaperTextShadow, PickerGlassCard } from "../../components/ui/PickerGlassCard";
import { ScreenContent } from "../../components/ui/ScreenContent";
import {
  ScreenScrollViewBottomInset,
  ScreenScrollViewMaxWidth,
  ScreenScrollViewSurface,
} from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import {
  assetImageCacheKey,
  buildProxyImageSource,
  GALLERY_TILE_PROXY_WIDTH,
} from "../../lib/assetImageSource";
import { useHardwareBack } from "../../lib/backHandler";
import { cn } from "../../lib/cn";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { filePreviewSourceIdentifier } from "../../lib/filePreviewGallery";
import { useRegisterFloatingOverlayChrome } from "../../lib/floatingOverlayChrome";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { canSaveToDownloads } from "../../lib/saveFileToDownloads";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useStableCallback } from "../../lib/useStableCallback";
import type { MediaVideoPreviewSource } from "../../lib/videoPreviewSource";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { pulseNativeGlassBackdrop } from "../../native/T3LiquidGlass";
import { refreshAssetUrl, useImageAssetUrlState } from "../../state/assets";
import { useProject, useThreadShell } from "../../state/entities";
import { useEnvironmentConnection } from "../../state/presentation";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useThreadServerBrowserTabs } from "../../state/preview";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRetryEnvironment } from "../connection/useRetryEnvironment";
import { fileRoutePathSegments } from "../files/filePath";
import {
  useHardwareKeyboardCommand,
  type HardwareKeyboardCommand,
} from "../keyboard/hardwareKeyboardCommands";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  IDLE_GALLERY_SELECTION,
  areAllIdsSelected,
  enterGallerySelection,
  exitGallerySelection,
  formatGalleryLinksForCopy,
  isGalleryDocDownloadable,
  isGalleryMediaDownloadable,
  pruneGallerySelection,
  startGalleryDocsBatchDownload,
  startGalleryMediaBatchDownload,
  toggleGallerySelectionBatch,
  toggleGallerySelectionItem,
  type GalleryMediaSaveDestination,
  type GallerySelectionState,
} from "./galleryBatchDownload";
import { ThreadMarkdownVideo } from "./ThreadMarkdownVideo";
import { BeforeAfterImageCompareModal } from "./BeforeAfterImageCompareModal";
import {
  countThreadGallerySources,
  extractThreadGallery,
  filterThreadGalleryBySources,
  groupThreadGalleryItemsByTime,
  resolveThreadGalleryImagePreview,
  sortThreadGalleryChronologically,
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
import { requestThreadMessageJump } from "@t3tools/client-runtime/thread-message-jump";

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

const EMPTY_ID_SET: ReadonlySet<string> = new Set();
const EMPTY_MEDIA_ITEMS: readonly ThreadGalleryMediaItem[] = [];
const EMPTY_DOC_ITEMS: readonly ThreadGalleryDocItem[] = [];
const EMPTY_LINK_ITEMS: readonly ThreadGalleryLinkItem[] = [];

const SELECTION_DISMISS_COMMANDS: ReadonlyArray<HardwareKeyboardCommand> = [
  "back",
  "paletteDismiss",
];
const NO_HARDWARE_COMMANDS: ReadonlyArray<HardwareKeyboardCommand> = [];

const GRID_GAP = 6;
const GRID_HORIZONTAL_PADDING = 16;
const SELECTION_BAR_MAX_WIDTH = 520;
const SELECTION_BAR_SCROLL_CLEARANCE = 132;
const GALLERY_LIST_DRAW_DISTANCE = 360;
const DOC_ROW_ESTIMATED_HEIGHT = 64;
const LINK_ROW_ESTIMATED_HEIGHT = 84;
const ANDROID_GLASS_HEADER_FALLBACK_HEIGHT = 84;

type GalleryListItem =
  | {
      readonly kind: "section-header";
      readonly key: string;
      readonly section: ThreadGalleryTimeSection<ThreadGalleryItemBase>;
      readonly firstSection: boolean;
    }
  | {
      readonly kind: "media-row";
      readonly key: string;
      readonly items: readonly ThreadGalleryMediaItem[];
      readonly isLastRowInSection: boolean;
    }
  | {
      readonly kind: "doc-row";
      readonly key: string;
      readonly item: ThreadGalleryDocItem;
      readonly isFirst: boolean;
      readonly isLast: boolean;
    }
  | {
      readonly kind: "link-row";
      readonly key: string;
      readonly item: ThreadGalleryLinkItem;
      readonly isFirst: boolean;
      readonly isLast: boolean;
    };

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

function areAllSectionItemsSelected(
  selectedIds: ReadonlySet<string>,
  items: readonly ThreadGalleryItemBase[],
): boolean {
  if (items.length === 0) return false;
  for (const item of items) {
    if (!selectedIds.has(item.id)) return false;
  }
  return true;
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

const shortItemDateFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getShortItemDateFormatter(locale: string, sameYear: boolean): Intl.DateTimeFormat | null {
  const cacheKey = `${locale}\u0000${sameYear ? "1" : "0"}`;
  const cached = shortItemDateFormatterCache.get(cacheKey);
  if (cached !== undefined) return cached;
  try {
    const formatter = new Intl.DateTimeFormat(locale || undefined, {
      month: "short",
      day: "numeric",
      ...(sameYear ? {} : { year: "numeric" }),
    });
    if (shortItemDateFormatterCache.size >= 16) {
      shortItemDateFormatterCache.clear();
    }
    shortItemDateFormatterCache.set(cacheKey, formatter);
    return formatter;
  } catch {
    return null;
  }
}

function formatShortItemDate(timestampMs: number, nowMs: number, locale: string): string | null {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return null;
  const itemDate = new Date(timestampMs);
  const sameYear = itemDate.getFullYear() === new Date(nowMs).getFullYear();
  const formatter = getShortItemDateFormatter(locale, sameYear);
  if (formatter === null) return null;
  try {
    return formatter.format(itemDate);
  } catch {
    return null;
  }
}

function groupedCardRowStyle(isFirst: boolean, isLast: boolean, isDark: boolean) {
  return {
    borderTopLeftRadius: isFirst ? 22 : 0,
    borderTopRightRadius: isFirst ? 22 : 0,
    borderBottomLeftRadius: isLast ? 22 : 0,
    borderBottomRightRadius: isLast ? 22 : 0,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderTopWidth: isFirst ? StyleSheet.hairlineWidth : 0,
    borderBottomWidth: isLast ? StyleSheet.hairlineWidth : 0,
    borderColor:
      Platform.OS === "android"
        ? isDark
          ? "rgba(255, 255, 255, 0.12)"
          : "rgba(17, 17, 20, 0.10)"
        : isDark
          ? "rgba(255, 255, 255, 0.10)"
          : "rgba(17, 17, 20, 0.08)",
    ...(Platform.OS === "android"
      ? {
          backgroundColor: isDark ? "rgba(18, 22, 34, 0.78)" : "rgba(255, 255, 255, 0.86)",
        }
      : undefined),
  };
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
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
      <View
        className="min-h-9 items-center justify-center rounded-full px-3.5 py-1.5"
        style={{
          backgroundColor: props.selected
            ? themeColorWithAlpha(props.accentPrimary, 0.92)
            : props.isDark
              ? "rgba(24, 30, 44, 0.76)"
              : "rgba(255, 255, 255, 0.84)",
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: props.selected
            ? themeColorWithAlpha(props.accentPrimary, props.isDark ? 0.76 : 0.62)
            : props.isDark
              ? "rgba(255, 255, 255, 0.18)"
              : "rgba(17, 17, 20, 0.12)",
        }}
      >
        {pillContent}
      </View>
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

const SectionHeaderRow = memo(function SectionHeaderRow(props: {
  readonly title: string;
  readonly count: number;
  readonly isDark: boolean;
  readonly selectionMode?: boolean;
  readonly allSelected?: boolean;
  readonly items?: readonly ThreadGalleryItemBase[];
  readonly onToggleSelectSection?: (items: readonly ThreadGalleryItemBase[]) => void;
}) {
  const gt = useGT();
  const shadow = androidWallpaperTextShadow(props.isDark);
  const { items, onToggleSelectSection } = props;
  return (
    <View className="flex-row items-center justify-between gap-2 px-1">
      <Text
        className="min-w-0 shrink font-t3-semibold text-xs uppercase tracking-wider text-foreground-secondary android:text-foreground"
        style={shadow}
        numberOfLines={1}
      >
        {props.title}
      </Text>
      <View className="flex-row items-center gap-2">
        <Text
          className="font-t3-medium text-xs text-foreground-muted android:text-foreground-secondary"
          style={[{ fontVariant: ["tabular-nums"] }, shadow]}
        >
          {props.count}
        </Text>
        {props.selectionMode && items && onToggleSelectSection ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              props.allSelected
                ? gt`Deselect ${{ section: props.title }}`
                : gt`Select ${{ section: props.title }}`
            }
            hitSlop={8}
            onPress={() => onToggleSelectSection(items)}
            className="rounded-full px-2.5 py-0.5 active:opacity-70"
            style={{
              backgroundColor: props.isDark
                ? "rgba(255, 255, 255, 0.12)"
                : "rgba(17, 17, 20, 0.08)",
            }}
          >
            <Text className="font-t3-semibold text-xs text-primary-text">
              {props.allSelected
                ? gt({ context: "verb, deselects all items in section" })`Deselect`
                : gt({ context: "verb, selects all items in section" })`Select`}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
});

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

function MediaSelectionIndicator(props: {
  readonly selected: boolean;
  readonly accentPrimary: string;
}) {
  return (
    <View
      pointerEvents="none"
      className="absolute right-1.5 top-1.5 items-center justify-center rounded-full"
      style={{
        width: 24,
        height: 24,
        backgroundColor: props.selected ? props.accentPrimary : "rgba(9, 12, 20, 0.36)",
        borderWidth: 1.5,
        borderColor: props.selected ? props.accentPrimary : "rgba(255, 255, 255, 0.85)",
      }}
    >
      {props.selected ? (
        <SymbolView
          name="checkmark"
          size={13}
          tintColor="#FFFFFF"
          type="monochrome"
          weight="bold"
        />
      ) : null}
    </View>
  );
}

function RowSelectionCheckbox(props: {
  readonly selected: boolean;
  readonly isDark: boolean;
  readonly accentPrimary: string;
}) {
  return (
    <View
      pointerEvents="none"
      className="items-center justify-center rounded-full"
      style={{
        width: 22,
        height: 22,
        backgroundColor: props.selected ? props.accentPrimary : "transparent",
        borderWidth: 1.5,
        borderColor: props.selected
          ? props.accentPrimary
          : props.isDark
            ? "rgba(255, 255, 255, 0.34)"
            : "rgba(17, 17, 20, 0.24)",
      }}
    >
      {props.selected ? (
        <SymbolView
          name="checkmark"
          size={12}
          tintColor="#FFFFFF"
          type="monochrome"
          weight="bold"
        />
      ) : null}
    </View>
  );
}

const GalleryImageTile = memo(function GalleryImageTile(props: {
  readonly item: ThreadGalleryMediaItem;
  readonly tileSize: number;
  readonly isDark: boolean;
  readonly accentPrimary: string;
  readonly selectionMode: boolean;
  readonly selected: boolean;
  readonly badgeLabel: string | null;
  readonly menuActions: MenuAction[];
  readonly onPressItem: (item: ThreadGalleryMediaItem) => void;
  readonly onMenuAction: (item: ThreadGalleryMediaItem, actionId: string) => void;
}) {
  const { item, onPressItem, onMenuAction } = props;
  const assetUrl = useImageAssetUrlState(
    item.imageResource?.environmentId ?? null,
    item.imageResource?.resource ?? null,
  );
  const baseUri =
    item.imageResource !== null
      ? assetUrl._tag === "Success"
        ? assetUrl.url
        : item.directUri
      : item.directUri;
  const retriedRef = useRef<{ itemId: string; uris: Set<string> }>({
    itemId: "",
    uris: new Set(),
  });
  const [refreshed, setRefreshed] = useState<{
    readonly forItemId: string;
    readonly forUri: string;
    readonly uri: string;
  } | null>(null);
  const activeUri =
    baseUri !== null && refreshed?.forItemId === item.id && refreshed.forUri === baseUri
      ? refreshed.uri
      : baseUri;
  const cacheKey =
    item.imageResource !== null && assetUrl._tag === "Success"
      ? assetImageCacheKey(
          item.imageResource.environmentId,
          item.imageResource.resource,
          assetUrl.fileRevision,
        )
      : undefined;
  const [failed, setFailed] = useState<{
    readonly forItemId: string;
    readonly uri: string;
  } | null>(null);
  const unavailable =
    (item.imageResource !== null && assetUrl._tag === "Failure" && item.directUri === null) ||
    (activeUri !== null && failed?.forItemId === item.id && failed.uri === activeUri);
  const isSvg =
    item.mimeType?.toLowerCase() === "image/svg+xml" || /\.svg(?:[?#]|$)/i.test(item.name);
  const tileSource =
    activeUri !== null
      ? isSvg
        ? cacheKey !== undefined
          ? { uri: activeUri, cacheKey }
          : { uri: activeUri }
        : buildProxyImageSource({
            uri: activeUri,
            cacheKey,
            maxWidth: GALLERY_TILE_PROXY_WIDTH,
            mimeType: item.mimeType ?? undefined,
            fileName: item.name,
          })
      : null;
  const handleImageError = () => {
    if (activeUri === null) return;
    const expectedItemId = item.id;
    const imageResource = item.imageResource;
    if (retriedRef.current.itemId !== expectedItemId) {
      retriedRef.current = { itemId: expectedItemId, uris: new Set() };
    }
    const retriedUris = retriedRef.current.uris;
    if (
      imageResource !== null &&
      baseUri !== null &&
      !retriedUris.has(baseUri) &&
      !retriedUris.has(activeUri)
    ) {
      retriedUris.add(baseUri);
      retriedUris.add(activeUri);
      void refreshAssetUrl(imageResource.environmentId, imageResource.resource)
        .then((nextUri) => {
          if (nextUri !== null && nextUri !== activeUri) {
            if (retriedRef.current.itemId === expectedItemId) {
              retriedRef.current.uris.add(nextUri);
            }
            setRefreshed({ forItemId: expectedItemId, forUri: baseUri, uri: nextUri });
          } else {
            setFailed({ forItemId: expectedItemId, uri: activeUri });
          }
        })
        .catch(() => {
          setFailed({ forItemId: expectedItemId, uri: activeUri });
        });
      return;
    }
    setFailed({ forItemId: expectedItemId, uri: activeUri });
  };
  const preview = resolveThreadGalleryImagePreview(item);
  const sourceIdentifier = preview !== null ? filePreviewSourceIdentifier(preview) : null;
  const isSelected = props.selectionMode && props.selected;
  const borderColor = isSelected
    ? props.accentPrimary
    : props.isDark
      ? "rgba(255, 255, 255, 0.12)"
      : "rgba(17, 17, 20, 0.08)";
  const fillColor = props.isDark ? "rgba(16, 20, 32, 0.68)" : "rgba(235, 239, 246, 0.85)";
  const tileImage =
    tileSource !== null && !unavailable ? (
      <Image
        source={tileSource}
        recyclingKey={`${item.id}:${tileSource.cacheKey ?? tileSource.uri}`}
        contentFit="cover"
        cachePolicy="memory-disk"
        allowDownscaling
        enforceEarlyResizing
        transition={0}
        accessible={false}
        onError={handleImageError}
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
    );

  // Keep Menu permanently mounted so toggling selectionMode never unmounts/remounts <Image>.
  return (
    <Menu
      shouldOpenOnLongPress
      actions={props.menuActions}
      onPressAction={({ nativeEvent }) => onMenuAction(item, nativeEvent.event)}
    >
      <Pressable
        accessibilityRole={props.selectionMode ? "button" : "imagebutton"}
        accessibilityLabel={item.name}
        accessibilityState={props.selectionMode ? { selected: props.selected } : undefined}
        onPress={() => onPressItem(item)}
        className="active:opacity-80"
        style={{
          width: props.tileSize,
          height: props.tileSize,
          borderRadius: 12,
          overflow: "hidden",
          backgroundColor: fillColor,
          borderWidth: isSelected ? 2.5 : StyleSheet.hairlineWidth,
          borderColor,
        }}
      >
        {sourceIdentifier !== null ? (
          <PresentationSource
            identifier={sourceIdentifier}
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
          >
            {tileImage}
          </PresentationSource>
        ) : (
          tileImage
        )}
        {isSelected ? (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundColor: themeColorWithAlpha(
                  props.accentPrimary,
                  props.isDark ? 0.22 : 0.16,
                ),
              },
            ]}
          />
        ) : null}
        {props.badgeLabel !== null ? <MediaSourceCornerBadge label={props.badgeLabel} /> : null}
        {props.selectionMode ? (
          <MediaSelectionIndicator selected={props.selected} accentPrimary={props.accentPrimary} />
        ) : null}
      </Pressable>
    </Menu>
  );
});

const GalleryVideoTile = memo(function GalleryVideoTile(props: {
  readonly item: ThreadGalleryMediaItem;
  readonly tileSize: number;
  readonly isDark: boolean;
  readonly accentPrimary: string;
  readonly selectionMode: boolean;
  readonly selected: boolean;
  readonly badgeLabel: string | null;
  readonly menuActions: MenuAction[];
  readonly onPressItem: (item: ThreadGalleryMediaItem) => void;
  readonly onMenuAction: (item: ThreadGalleryMediaItem, actionId: string) => void;
}) {
  const { item, onPressItem, onMenuAction } = props;
  const isSelected = props.selectionMode && props.selected;
  const borderColor = isSelected
    ? props.accentPrimary
    : props.isDark
      ? "rgba(255, 255, 255, 0.14)"
      : "rgba(17, 17, 20, 0.10)";
  const fillColor = props.isDark ? "rgba(13, 17, 28, 0.78)" : "rgba(30, 36, 52, 0.82)";

  return (
    <Menu
      shouldOpenOnLongPress
      actions={props.menuActions}
      onPressAction={({ nativeEvent }) => onMenuAction(item, nativeEvent.event)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={item.name}
        accessibilityState={props.selectionMode ? { selected: props.selected } : undefined}
        onPress={() => onPressItem(item)}
        className="active:opacity-80"
        style={{
          width: props.tileSize,
          height: props.tileSize,
          borderRadius: 12,
          overflow: "hidden",
          backgroundColor: fillColor,
          borderWidth: isSelected ? 2.5 : StyleSheet.hairlineWidth,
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
            {item.name}
          </Text>
        </View>
        {isSelected ? (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundColor: themeColorWithAlpha(
                  props.accentPrimary,
                  props.isDark ? 0.22 : 0.16,
                ),
              },
            ]}
          />
        ) : null}
        {props.badgeLabel !== null ? <MediaSourceCornerBadge label={props.badgeLabel} /> : null}
        {props.selectionMode ? (
          <MediaSelectionIndicator selected={props.selected} accentPrimary={props.accentPrimary} />
        ) : null}
      </Pressable>
    </Menu>
  );
});

const GalleryDocRow = memo(function GalleryDocRow(props: {
  readonly item: ThreadGalleryDocItem;
  readonly showTopBorder: boolean;
  readonly dividerColor: string;
  readonly isDark: boolean;
  readonly accentPrimary: string;
  readonly selectionMode: boolean;
  readonly selected: boolean;
  readonly sourceLabel: string;
  readonly nowMs: number;
  readonly locale: string;
  readonly menuActions: MenuAction[];
  readonly onPressItem: (item: ThreadGalleryDocItem) => void;
  readonly onMenuAction: (item: ThreadGalleryDocItem, actionId: string) => void;
}) {
  const { item, onPressItem, onMenuAction } = props;
  const shortDate = formatShortItemDate(item.timestampMs, props.nowMs, props.locale);
  const metaLine = [item.subtitle, props.sourceLabel, shortDate]
    .filter((part): part is string => Boolean(part && part.trim().length > 0))
    .join(" · ");
  const isSelected = props.selectionMode && props.selected;

  return (
    <View
      style={
        props.showTopBorder
          ? {
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: props.dividerColor,
            }
          : undefined
      }
    >
      <Menu
        shouldOpenOnLongPress
        actions={props.menuActions}
        onPressAction={({ nativeEvent }) => onMenuAction(item, nativeEvent.event)}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={item.name}
          accessibilityState={props.selectionMode ? { selected: props.selected } : undefined}
          onPress={() => onPressItem(item)}
          className="flex-row items-center gap-3 px-4 py-3 active:bg-subtle"
          style={
            isSelected
              ? {
                  backgroundColor: themeColorWithAlpha(
                    props.accentPrimary,
                    props.isDark ? 0.14 : 0.09,
                  ),
                }
              : undefined
          }
        >
          {props.selectionMode ? (
            <RowSelectionCheckbox
              selected={props.selected}
              isDark={props.isDark}
              accentPrimary={props.accentPrimary}
            />
          ) : null}
          <DocExtensionBadge extension={item.extension} isDark={props.isDark} />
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
          {props.selectionMode ? null : (
            <SymbolView name="chevron.right" size={14} tintColorClassName="accent-chevron" />
          )}
        </Pressable>
      </Menu>
    </View>
  );
});

const GalleryLinkRow = memo(function GalleryLinkRow(props: {
  readonly item: ThreadGalleryLinkItem;
  readonly showTopBorder: boolean;
  readonly dividerColor: string;
  readonly isDark: boolean;
  readonly accentPrimary: string;
  readonly selectionMode: boolean;
  readonly selected: boolean;
  readonly sourceLabel: string;
  readonly nowMs: number;
  readonly locale: string;
  readonly menuActions: MenuAction[];
  readonly onPressItem: (item: ThreadGalleryLinkItem) => void;
  readonly onMenuAction: (item: ThreadGalleryLinkItem, actionId: string) => void;
}) {
  const { item, onPressItem, onMenuAction } = props;
  const shortDate = formatShortItemDate(item.timestampMs, props.nowMs, props.locale);
  const metaLine = [item.host, props.sourceLabel, shortDate]
    .filter((part): part is string => Boolean(part && part.trim().length > 0))
    .join(" · ");
  const isSelected = props.selectionMode && props.selected;

  return (
    <View
      style={
        props.showTopBorder
          ? {
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: props.dividerColor,
            }
          : undefined
      }
    >
      <Menu
        shouldOpenOnLongPress
        actions={props.menuActions}
        onPressAction={({ nativeEvent }) => onMenuAction(item, nativeEvent.event)}
      >
        <Pressable
          accessibilityRole={props.selectionMode ? "button" : "link"}
          accessibilityLabel={item.title}
          accessibilityState={props.selectionMode ? { selected: props.selected } : undefined}
          onPress={() => onPressItem(item)}
          className="flex-row items-center gap-3 px-4 py-3 active:bg-subtle"
          style={
            isSelected
              ? {
                  backgroundColor: themeColorWithAlpha(
                    props.accentPrimary,
                    props.isDark ? 0.14 : 0.09,
                  ),
                }
              : undefined
          }
        >
          {props.selectionMode ? (
            <RowSelectionCheckbox
              selected={props.selected}
              isDark={props.isDark}
              accentPrimary={props.accentPrimary}
            />
          ) : null}
          <View
            className="items-center justify-center rounded-xl"
            style={{
              width: 38,
              height: 38,
              backgroundColor: props.isDark
                ? "rgba(255, 255, 255, 0.08)"
                : "rgba(17, 17, 20, 0.06)",
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: props.isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(17, 17, 20, 0.10)",
            }}
          >
            <SymbolView name="link" size={17} tintColorClassName="accent-foreground-secondary" />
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
          {props.selectionMode ? null : (
            <SymbolView name="arrow.up.right" size={14} tintColorClassName="accent-chevron" />
          )}
        </Pressable>
      </Menu>
    </View>
  );
});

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

function GallerySelectionBar(props: {
  readonly activeTab: ThreadGalleryTab;
  readonly isDark: boolean;
  readonly selectedCount: number;
  readonly visibleCount: number;
  readonly allVisibleSelected: boolean;
  readonly downloadableMediaCount: number;
  readonly downloadableDocsCount: number;
  readonly supportsDownloads: boolean;
  readonly onCancel: () => void;
  readonly onToggleSelectAll: () => void;
  readonly onSaveMedia: (destination: GalleryMediaSaveDestination) => void;
  readonly onDownloadDocs: () => void;
  readonly onCopyLinks: () => void;
  readonly onShareLinks: () => void;
}) {
  const gt = useGT();
  const isAndroid = Platform.OS === "android";

  const mediaDisabled = props.selectedCount === 0 || props.downloadableMediaCount === 0;
  const docsDisabled = props.selectedCount === 0 || props.downloadableDocsCount === 0;
  const linksDisabled = props.selectedCount === 0;

  const mediaPrimaryLabel =
    props.downloadableMediaCount > 0
      ? gt`Save (${{ count: props.downloadableMediaCount }})`
      : gt`Save to Photos`;
  const docsPrimaryLabel = props.supportsDownloads
    ? props.downloadableDocsCount > 0
      ? gt`Download (${{ count: props.downloadableDocsCount }})`
      : gt`Download`
    : props.downloadableDocsCount > 0
      ? gt`Save (${{ count: props.downloadableDocsCount }})`
      : gt`Save / Share`;
  const linksPrimaryLabel =
    props.selectedCount > 0 ? gt`Copy (${{ count: props.selectedCount }})` : gt`Copy links`;

  const docsPrimaryButton = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={docsPrimaryLabel}
      accessibilityState={{ disabled: docsDisabled }}
      disabled={docsDisabled}
      onPress={props.onDownloadDocs}
      className={cn(
        "min-h-[44px] flex-1 flex-row items-center justify-center gap-1.5 rounded-full px-3.5 active:opacity-75",
        docsDisabled ? "bg-subtle-strong android:bg-subtle" : "bg-primary",
      )}
      style={{ opacity: docsDisabled ? 0.45 : 1 }}
    >
      <SymbolView
        name={props.supportsDownloads ? "arrow.down.to.line" : "square.and.arrow.up"}
        size={15}
        tintColorClassName={docsDisabled ? "accent-foreground-muted" : "accent-primary-foreground"}
        type="monochrome"
        weight="semibold"
      />
      <Text
        numberOfLines={1}
        className={cn(
          "min-w-0 shrink font-t3-medium text-sm",
          docsDisabled ? "text-foreground-muted" : "text-primary-foreground",
        )}
      >
        {docsPrimaryLabel}
      </Text>
    </Pressable>
  );

  const barBody = (
    <View className="px-3 pb-3 pt-2">
      <View className="flex-row items-center gap-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Cancel selection`}
          hitSlop={4}
          onPress={props.onCancel}
          className="h-10 w-10 items-center justify-center rounded-full active:bg-subtle"
        >
          <SymbolView
            name="xmark"
            size={16}
            tintColorClassName="accent-icon"
            type="monochrome"
            weight="semibold"
          />
        </Pressable>
        <View className="min-w-0 flex-1" accessibilityLiveRegion="polite">
          <Text
            numberOfLines={1}
            style={{ fontVariant: ["tabular-nums"] }}
            className="font-t3-semibold text-sm text-foreground"
          >
            {props.selectedCount > 0
              ? gt`${{ count: props.selectedCount }} selected`
              : gt`Tap items to select`}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.allVisibleSelected ? gt`Deselect all` : gt`Select all`}
          accessibilityState={{ disabled: props.visibleCount === 0 }}
          disabled={props.visibleCount === 0}
          hitSlop={4}
          onPress={props.onToggleSelectAll}
          className="min-h-9 items-center justify-center rounded-full border border-border-subtle bg-subtle px-3 active:opacity-75"
          style={{ opacity: props.visibleCount === 0 ? 0.45 : 1 }}
        >
          <Text numberOfLines={1} className="font-t3-medium text-xs text-primary-text">
            {props.allVisibleSelected ? gt`Deselect all` : gt`Select all`}
          </Text>
        </Pressable>
      </View>

      <View className="mb-2.5 mt-1.5 h-px bg-border-subtle" />

      <View className="flex-row items-center gap-2">
        {props.activeTab === "media" ? (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                props.downloadableMediaCount > 0
                  ? gt`Save ${{ count: props.downloadableMediaCount }} to Photos`
                  : gt`Save to Photos`
              }
              accessibilityState={{ disabled: mediaDisabled }}
              disabled={mediaDisabled}
              onPress={() => props.onSaveMedia("photos")}
              className={cn(
                "min-h-[44px] flex-1 flex-row items-center justify-center gap-1.5 rounded-full px-3.5 active:opacity-75",
                mediaDisabled ? "bg-subtle-strong android:bg-subtle" : "bg-primary",
              )}
              style={{ opacity: mediaDisabled ? 0.45 : 1 }}
            >
              <SymbolView
                name="tray.and.arrow.down"
                size={15}
                tintColorClassName={
                  mediaDisabled ? "accent-foreground-muted" : "accent-primary-foreground"
                }
                type="monochrome"
                weight="semibold"
              />
              <Text
                numberOfLines={1}
                className={cn(
                  "min-w-0 shrink font-t3-medium text-sm",
                  mediaDisabled ? "text-foreground-muted" : "text-primary-foreground",
                )}
              >
                {mediaPrimaryLabel}
              </Text>
            </Pressable>
            {props.supportsDownloads ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Save to Downloads`}
                accessibilityState={{ disabled: mediaDisabled }}
                disabled={mediaDisabled}
                onPress={() => props.onSaveMedia("downloads")}
                className={cn(
                  "min-h-[44px] flex-row items-center justify-center gap-1.5 rounded-full px-3.5 active:opacity-75",
                  mediaDisabled
                    ? "bg-subtle-strong android:bg-subtle"
                    : "border border-secondary-border bg-secondary android:border-border android:bg-subtle-strong",
                )}
                style={{ opacity: mediaDisabled ? 0.45 : 1 }}
              >
                <SymbolView
                  name="folder"
                  size={15}
                  tintColorClassName={
                    mediaDisabled ? "accent-foreground-muted" : "accent-secondary-foreground"
                  }
                  type="monochrome"
                  weight="semibold"
                />
                <Text
                  numberOfLines={1}
                  className={cn(
                    "font-t3-medium text-sm",
                    mediaDisabled ? "text-foreground-muted" : "text-secondary-foreground",
                  )}
                >
                  {gt`Downloads`}
                </Text>
              </Pressable>
            ) : null}
          </>
        ) : props.activeTab === "docs" ? (
          docsPrimaryButton
        ) : (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={linksPrimaryLabel}
              accessibilityState={{ disabled: linksDisabled }}
              disabled={linksDisabled}
              onPress={props.onCopyLinks}
              className={cn(
                "min-h-[44px] flex-1 flex-row items-center justify-center gap-1.5 rounded-full px-3.5 active:opacity-75",
                linksDisabled ? "bg-subtle-strong android:bg-subtle" : "bg-primary",
              )}
              style={{ opacity: linksDisabled ? 0.45 : 1 }}
            >
              <SymbolView
                name="doc.on.doc"
                size={15}
                tintColorClassName={
                  linksDisabled ? "accent-foreground-muted" : "accent-primary-foreground"
                }
                type="monochrome"
                weight="semibold"
              />
              <Text
                numberOfLines={1}
                className={cn(
                  "min-w-0 shrink font-t3-medium text-sm",
                  linksDisabled ? "text-foreground-muted" : "text-primary-foreground",
                )}
              >
                {linksPrimaryLabel}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Share`}
              accessibilityState={{ disabled: linksDisabled }}
              disabled={linksDisabled}
              onPress={props.onShareLinks}
              className={cn(
                "min-h-[44px] flex-row items-center justify-center gap-1.5 rounded-full px-4 active:opacity-75",
                linksDisabled
                  ? "bg-subtle-strong android:bg-subtle"
                  : "border border-secondary-border bg-secondary android:border-border android:bg-subtle-strong",
              )}
              style={{ opacity: linksDisabled ? 0.45 : 1 }}
            >
              <SymbolView
                name="square.and.arrow.up"
                size={15}
                tintColorClassName={
                  linksDisabled ? "accent-foreground-muted" : "accent-secondary-foreground"
                }
                type="monochrome"
                weight="semibold"
              />
              <Text
                numberOfLines={1}
                className={cn(
                  "font-t3-medium text-sm",
                  linksDisabled ? "text-foreground-muted" : "text-secondary-foreground",
                )}
              >
                {gt`Share`}
              </Text>
            </Pressable>
          </>
        )}
      </View>
    </View>
  );

  if (isAndroid) {
    return (
      <GlassSurface
        backdropChannel="content"
        sampleSiblingScopes
        tuningGroup="controls"
        forceNested={false}
        cornerRadius={24}
        blurRadius={18}
        refraction={0.22}
        tintColor={props.isDark ? "rgba(22, 26, 38, 0.64)" : "rgba(248, 250, 255, 0.84)"}
        fallbackColor={props.isDark ? "rgba(18, 22, 34, 0.94)" : "rgba(255, 255, 255, 0.96)"}
        rimColor={props.isDark ? "rgba(255, 255, 255, 0.22)" : "rgba(0, 0, 0, 0.10)"}
        shadeColor={props.isDark ? ANDROID_DARK_FLOATING_GLASS_SHADE : undefined}
      >
        {barBody}
      </GlassSurface>
    );
  }

  return (
    <View
      style={{
        borderRadius: 24,
        boxShadow: [
          {
            offsetX: 0,
            offsetY: 4,
            blurRadius: 14,
            color: props.isDark ? "rgba(0, 0, 0, 0.28)" : "rgba(0, 0, 0, 0.10)",
          },
        ],
      }}
    >
      <GlassSurface
        cornerRadius={24}
        chrome={props.isDark ? "none" : undefined}
        tintColor={Platform.OS === "ios" ? null : undefined}
        className="bg-transparent"
      >
        {barBody}
      </GlassSurface>
    </View>
  );
}

export function ThreadMediaGalleryScreen(props: StaticScreenProps<ThreadMediaGalleryRouteParams>) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const scrollBottomInset = use(ScreenScrollViewBottomInset);
  const scrollMaxWidth = use(ScreenScrollViewMaxWidth);
  const scrollSurface = use(ScreenScrollViewSurface);
  const contentTopInset = useContentTopInset();
  const outerGlassHeaderTopInset = useGlassHeaderTopInset();
  const hostedGlassHeaderOverlay = useHasHostedGlassHeaderOverlay();
  const [measuredHeaderHeight, setMeasuredHeaderHeight] = useState(0);
  const hostsAndroidGlassHeaderOverlay = Platform.OS === "android" && !hostedGlassHeaderOverlay;
  const effectiveGlassHeaderTopInset = hostsAndroidGlassHeaderOverlay
    ? measuredHeaderHeight > 0
      ? measuredHeaderHeight
      : Math.max(insets.top, 12) + ANDROID_GLASS_HEADER_FALLBACK_HEIGHT
    : outerGlassHeaderTopInset;
  useRegisterFloatingOverlayChrome(hostsAndroidGlassHeaderOverlay, {
    topHeight: effectiveGlassHeaderTopInset,
  });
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
  const [selection, setSelection] = useState<GallerySelectionState>(IDLE_GALLERY_SELECTION);
  const [supportsDownloads] = useState(() => canSaveToDownloads());
  const docsShareSourceId = useId();
  const [nowMs] = useState(() => Date.now());
  const [measuredGridWidth, setMeasuredGridWidth] = useState(0);
  const [previewImage, setPreviewImage] = useState<FilePreviewSource | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const { tabs: serverBrowserTabs } = useThreadServerBrowserTabs({
    environmentId,
    threadId,
    enabled: true,
  });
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

  const currentTabRawItems: readonly ThreadGalleryItemBase[] =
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

  const visibleItems =
    activeTab === "media" ? filteredMedia : activeTab === "docs" ? filteredDocs : filteredLinks;
  const visibleIds = useMemo(() => visibleItems.map((item) => item.id), [visibleItems]);
  const visibleIdSet = useMemo(() => new Set(visibleIds), [visibleIds]);
  const effectiveSelection = useMemo(
    () => pruneGallerySelection(selection, visibleIdSet),
    [selection, visibleIdSet],
  );
  const selectionMode = effectiveSelection.active;
  const effectiveSelectedIds = effectiveSelection.active
    ? effectiveSelection.selectedIds
    : EMPTY_ID_SET;
  const selectedCount = effectiveSelectedIds.size;
  const allVisibleSelected = selectionMode && areAllIdsSelected(effectiveSelectedIds, visibleIds);

  const selectedMedia = useMemo(
    () =>
      selectionMode && activeTab === "media"
        ? filteredMedia.filter((item) => effectiveSelectedIds.has(item.id))
        : EMPTY_MEDIA_ITEMS,
    [selectionMode, activeTab, filteredMedia, effectiveSelectedIds],
  );
  const downloadableSelectedMedia = useMemo(
    () => selectedMedia.filter(isGalleryMediaDownloadable),
    [selectedMedia],
  );
  const selectedDocs = useMemo(
    () =>
      selectionMode && activeTab === "docs"
        ? filteredDocs.filter((item) => effectiveSelectedIds.has(item.id))
        : EMPTY_DOC_ITEMS,
    [selectionMode, activeTab, filteredDocs, effectiveSelectedIds],
  );
  const downloadableSelectedDocs = useMemo(
    () => selectedDocs.filter(isGalleryDocDownloadable),
    [selectedDocs],
  );
  const selectedLinks = useMemo(
    () =>
      selectionMode && activeTab === "links"
        ? filteredLinks.filter((item) => effectiveSelectedIds.has(item.id))
        : EMPTY_LINK_ITEMS,
    [selectionMode, activeTab, filteredLinks, effectiveSelectedIds],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes Android live glass backdrop sampling when the floating selection bar mounts
  useEffect(() => {
    if (Platform.OS === "android" && selectionMode) {
      pulseNativeGlassBackdrop(360);
    }
  }, [selectionMode]);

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
    const chronologicalImages = sortThreadGalleryChronologically(
      filteredMedia.filter((item) => item.mediaKind === "image"),
    );
    const items: FilePreviewItem[] = [];
    for (const item of chronologicalImages) {
      const preview = resolveThreadGalleryImagePreview(item);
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

  const handleEnterSelection = (initialId?: string) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    setSelection(enterGallerySelection(initialId));
  };

  const handleExitSelection = () => {
    setSelection(exitGallerySelection());
  };

  const handleToggleItem = (id: string) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setSelection((current) =>
      toggleGallerySelectionItem(pruneGallerySelection(current, visibleIdSet), id),
    );
  };

  const handleToggleBatch = (ids: readonly string[]) => {
    if (ids.length === 0) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    setSelection((current) =>
      toggleGallerySelectionBatch(pruneGallerySelection(current, visibleIdSet), ids),
    );
  };

  useHardwareBack(selectionMode, () => {
    handleExitSelection();
    return true;
  });

  const handleDismissSelectionCommand = useStableCallback(() => {
    if (!selectionMode) return false;
    handleExitSelection();
    return true;
  });

  useHardwareKeyboardCommand(
    selectionMode ? SELECTION_DISMISS_COMMANDS : NO_HARDWARE_COMMANDS,
    handleDismissSelectionCommand,
  );

  const handleBatchSaveMedia = (destination: GalleryMediaSaveDestination) => {
    if (downloadableSelectedMedia.length === 0) return;
    const items = downloadableSelectedMedia;
    handleExitSelection();
    void startGalleryMediaBatchDownload({
      items,
      destination,
      environmentId,
      threadId,
    }).catch(() => undefined);
  };

  const handleBatchDownloadDocs = () => {
    if (downloadableSelectedDocs.length === 0) return;
    const items = downloadableSelectedDocs;
    handleExitSelection();
    void startGalleryDocsBatchDownload({
      items,
      environmentId,
      threadId,
      sourceIdentifier: docsShareSourceId,
    }).catch(() => undefined);
  };

  const handleBatchCopyLinks = () => {
    if (selectedLinks.length === 0) return;
    const text = formatGalleryLinksForCopy(selectedLinks);
    if (text.trim().length === 0) return;
    copyTextWithHaptic(text, { target: "links" });
    handleExitSelection();
  };

  const handleBatchShareLinks = () => {
    if (selectedLinks.length === 0) return;
    const text = formatGalleryLinksForCopy(selectedLinks);
    if (text.trim().length === 0) return;
    handleExitSelection();
    void Share.share({ message: text }).catch(() => {
      Dialog.alert(gt`Could not share links`, gt`The selected links could not be shared.`);
    });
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
    const preview = resolveThreadGalleryImagePreview(item);
    if (preview === null) return;
    setPreviewImage({
      ...preview,
      sourceIdentifier: filePreviewSourceIdentifier(preview),
      gallery: filteredImageGallery,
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

  const handleToggleSectionItems = useStableCallback((items: readonly ThreadGalleryItemBase[]) => {
    if (items.length === 0) return;
    handleToggleBatch(items.map((item) => item.id));
  });

  const handleMediaTilePress = useStableCallback((item: ThreadGalleryMediaItem) => {
    if (selectionMode) {
      handleToggleItem(item.id);
    } else {
      handleOpenMedia(item);
    }
  });

  const handleMediaMenuAction = useStableCallback(
    (item: ThreadGalleryMediaItem, actionId: string) => {
      if (actionId === "select") {
        handleEnterSelection(item.id);
      } else if (actionId === "open") {
        handleOpenMedia(item);
      } else if (actionId === "jump" && item.messageId !== null) {
        handleJumpToMessage(item.messageId);
      }
    },
  );

  const handleDocRowPress = useStableCallback((item: ThreadGalleryDocItem) => {
    if (selectionMode) {
      handleToggleItem(item.id);
    } else {
      handleOpenDoc(item);
    }
  });

  const handleDocMenuAction = useStableCallback((item: ThreadGalleryDocItem, actionId: string) => {
    if (actionId === "select") {
      handleEnterSelection(item.id);
    } else if (actionId === "open") {
      handleOpenDoc(item);
    } else if (actionId === "copy") {
      if (item.target.kind === "workspace-file") {
        copyTextWithHaptic(item.target.path, { target: "file path" });
      } else if (item.target.kind === "external-doc") {
        copyTextWithHaptic(item.target.url, { target: "link" });
      } else {
        copyTextWithHaptic(item.target.name, { target: "filename" });
      }
    } else if (actionId === "jump" && item.messageId !== null) {
      handleJumpToMessage(item.messageId);
    }
  });

  const handleLinkRowPress = useStableCallback((item: ThreadGalleryLinkItem) => {
    if (selectionMode) {
      handleToggleItem(item.id);
    } else {
      handleOpenExternalUrl(item.url);
    }
  });

  const handleLinkMenuAction = useStableCallback(
    (item: ThreadGalleryLinkItem, actionId: string) => {
      if (actionId === "select") {
        handleEnterSelection(item.id);
      } else if (actionId === "open") {
        handleOpenExternalUrl(item.url);
      } else if (actionId === "copy") {
        copyTextWithHaptic(item.url, { target: "link" });
      } else if (actionId === "jump" && item.messageId !== null) {
        handleJumpToMessage(item.messageId);
      }
    },
  );

  const mediaMenuActions = useMemo(() => {
    const selectAction: MenuAction = {
      id: "select",
      title: gt({ context: "verb, enters multi-select mode" })`Select`,
      image: "checkmark.circle",
    };
    const openAction: MenuAction = {
      id: "open",
      title: gt`Open preview`,
      image: "eye",
    };
    const jumpAction: MenuAction = {
      id: "jump",
      title: gt`Jump to message`,
      image: "text.bubble",
    };
    const base: MenuAction[] = selectionMode ? [openAction] : [selectAction, openAction];
    return {
      withJump: [...base, jumpAction],
      withoutJump: base,
    };
  }, [gt, selectionMode]);

  const docMenuActions = useMemo(() => {
    const selectAction: MenuAction = {
      id: "select",
      title: gt({ context: "verb, enters multi-select mode" })`Select`,
      image: "checkmark.circle",
    };
    const openAction: MenuAction = {
      id: "open",
      title: gt({ context: "verb, opens a document" })`Open`,
      image: "doc.text",
    };
    const jumpAction: MenuAction = {
      id: "jump",
      title: gt`Jump to message`,
      image: "text.bubble",
    };
    const build = (copyTitle: string, copyImage: string) => {
      const copyAction: MenuAction = { id: "copy", title: copyTitle, image: copyImage };
      const base: MenuAction[] = selectionMode
        ? [openAction, copyAction]
        : [selectAction, openAction, copyAction];
      return {
        withJump: [...base, jumpAction],
        withoutJump: base,
      };
    };
    return {
      "external-doc": build(gt`Copy link`, "link"),
      "workspace-file": build(gt`Copy path`, "doc.on.doc"),
      attachment: build(gt`Copy filename`, "doc.on.doc"),
    };
  }, [gt, selectionMode]);

  const linkMenuActions = useMemo(() => {
    const selectAction: MenuAction = {
      id: "select",
      title: gt({ context: "verb, enters multi-select mode" })`Select`,
      image: "checkmark.circle",
    };
    const openAction: MenuAction = {
      id: "open",
      title: gt`Open link`,
      image: "arrow.up.right",
    };
    const copyAction: MenuAction = {
      id: "copy",
      title: gt`Copy link`,
      image: "doc.on.doc",
    };
    const jumpAction: MenuAction = {
      id: "jump",
      title: gt`Jump to message`,
      image: "text.bubble",
    };
    const base: MenuAction[] = selectionMode
      ? [openAction, copyAction]
      : [selectAction, openAction, copyAction];
    return {
      withJump: [...base, jumpAction],
      withoutJump: base,
    };
  }, [gt, selectionMode]);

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
    const nextSources = new Set(selectedSources);
    if (nextSources.has(source)) nextSources.delete(source);
    else nextSources.add(source);
    setSelectedSources(nextSources);
    if (selection.active) {
      const nextVisible = applySourceFilter(currentTabRawItems, nextSources);
      const nextVisibleIds = new Set(nextVisible.map((item) => item.id));
      setSelection((current) => pruneGallerySelection(current, nextVisibleIds));
    }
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

  const headerTitle = selectionMode
    ? selectedCount > 0
      ? gt`${{ count: selectedCount }} selected`
      : gt`Select items`
    : gt`Media, links & docs`;

  const comparableImages = useMemo(() => {
    const source = selectionMode
      ? selectedMedia.filter((item) => item.mediaKind === "image")
      : filteredMedia.filter((item) => item.mediaKind === "image");
    return source;
  }, [filteredMedia, selectedMedia, selectionMode]);
  const comparePair =
    comparableImages.length >= 2
      ? {
          before: comparableImages[comparableImages.length - 1] ?? null,
          after: comparableImages[0] ?? null,
        }
      : { before: null, after: null };
  const canCompareCaptures = activeTab === "media" && comparableImages.length >= 2;
  const openLiveBrowserPreview =
    serverBrowserTabs.length > 0
      ? () => {
          navigation.navigate("ThreadBrowserPreview", {
            environmentId: String(environmentId),
            threadId: String(threadId),
            tabId: serverBrowserTabs[0]?.tabId,
          });
        }
      : undefined;

  const headerActions: ReadonlyArray<AppBarAction> | undefined = selectionMode
    ? [
        ...(canCompareCaptures
          ? [
              {
                id: "compare-selected",
                accessibilityLabel: gt`Compare before and after`,
                label: gt`Compare`,
                icon: "square.split.2x1" as AppSymbolName,
                trailingIcon: null,
                onPress: () => setCompareOpen(true),
              },
            ]
          : []),
        {
          id: "cancel-selection",
          accessibilityLabel: gt`Cancel`,
          label: gt`Cancel`,
          icon: "xmark",
          trailingIcon: null,
          onPress: handleExitSelection,
        },
      ]
    : activeFilteredCount > 0 || openLiveBrowserPreview
      ? [
          ...(openLiveBrowserPreview
            ? [
                {
                  id: "open-live-preview",
                  accessibilityLabel: gt`Open live preview`,
                  icon: "globe" as AppSymbolName,
                  trailingIcon: null,
                  onPress: openLiveBrowserPreview,
                },
              ]
            : []),
          ...(canCompareCaptures
            ? [
                {
                  id: "compare-captures",
                  accessibilityLabel: gt`Compare before and after`,
                  icon: "square.split.2x1" as AppSymbolName,
                  trailingIcon: null,
                  onPress: () => setCompareOpen(true),
                },
              ]
            : []),
          ...(activeFilteredCount > 0
            ? [
                {
                  id: "select",
                  accessibilityLabel: gt({ context: "verb, enters multi-select mode" })`Select`,
                  label: gt({ context: "verb, enters multi-select mode" })`Select`,
                  icon: "checkmark.circle" as AppSymbolName,
                  trailingIcon: null,
                  onPress: () => handleEnterSelection(),
                },
              ]
            : []),
        ]
      : undefined;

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

  const listItems = useMemo<readonly GalleryListItem[]>(() => {
    if (activeFilteredCount === 0) return [];
    const rows: GalleryListItem[] = [];
    if (activeTab === "media") {
      mediaSections.forEach((section, sectionIndex) => {
        rows.push({
          kind: "section-header",
          key: `media-header:${section.key}`,
          section,
          firstSection: sectionIndex === 0,
        });
        for (let offset = 0; offset < section.items.length; offset += columns) {
          const rowIndex = offset / columns;
          rows.push({
            kind: "media-row",
            key: `media-row:${section.key}:${columns}:${rowIndex}`,
            items: section.items.slice(offset, offset + columns),
            isLastRowInSection: offset + columns >= section.items.length,
          });
        }
      });
      return rows;
    }
    if (activeTab === "docs") {
      docSections.forEach((section, sectionIndex) => {
        rows.push({
          kind: "section-header",
          key: `doc-header:${section.key}`,
          section,
          firstSection: sectionIndex === 0,
        });
        const count = section.items.length;
        section.items.forEach((docItem, index) => {
          rows.push({
            kind: "doc-row",
            key: `doc-row:${section.key}:${docItem.id}`,
            item: docItem,
            isFirst: index === 0,
            isLast: index === count - 1,
          });
        });
      });
      return rows;
    }
    linkSections.forEach((section, sectionIndex) => {
      rows.push({
        kind: "section-header",
        key: `link-header:${section.key}`,
        section,
        firstSection: sectionIndex === 0,
      });
      const count = section.items.length;
      section.items.forEach((linkItem, index) => {
        rows.push({
          kind: "link-row",
          key: `link-row:${section.key}:${linkItem.id}`,
          item: linkItem,
          isFirst: index === 0,
          isLast: index === count - 1,
        });
      });
    });
    return rows;
  }, [activeFilteredCount, activeTab, mediaSections, docSections, linkSections, columns]);

  const listExtraData = useMemo(
    () => ({
      selectionMode,
      effectiveSelectedIds,
      tileSize,
      isDark,
      accentPrimary,
      hasMixedMediaSources,
      selectedSourcesSize: selectedSources.size,
      mediaMenuActions,
      docMenuActions,
      linkMenuActions,
      locale,
      nowMs,
      dividerColor,
    }),
    [
      selectionMode,
      effectiveSelectedIds,
      tileSize,
      isDark,
      accentPrimary,
      hasMixedMediaSources,
      selectedSources.size,
      mediaMenuActions,
      docMenuActions,
      linkMenuActions,
      locale,
      nowMs,
      dividerColor,
    ],
  );

  const getFixedItemSize = (item: GalleryListItem): number | undefined => {
    if (item.kind === "media-row") {
      return tileSize + (item.isLastRowInSection ? 0 : GRID_GAP);
    }
    return undefined;
  };

  const renderGalleryListItem = ({ item }: { readonly item: GalleryListItem }) => {
    switch (item.kind) {
      case "section-header": {
        const allSectionSelected =
          selectionMode && areAllSectionItemsSelected(effectiveSelectedIds, item.section.items);
        return (
          <View
            className="px-4"
            style={{
              paddingTop: item.firstSection ? 0 : 20,
              paddingBottom: 10,
            }}
          >
            <SectionHeaderRow
              title={item.section.title}
              count={item.section.items.length}
              isDark={isDark}
              selectionMode={selectionMode}
              allSelected={allSectionSelected}
              items={item.section.items}
              onToggleSelectSection={handleToggleSectionItems}
            />
          </View>
        );
      }

      case "media-row":
        return (
          <View
            className="flex-row px-4"
            style={{
              gap: GRID_GAP,
              paddingBottom: item.isLastRowInSection ? 0 : GRID_GAP,
            }}
          >
            {item.items.map((mediaItem, columnIndex) => {
              const selected = selectionMode && effectiveSelectedIds.has(mediaItem.id);
              const showBadge =
                mediaItem.primarySource !== "final" ||
                (selectedSources.size === 0 && hasMixedMediaSources);
              const badgeLabel = showBadge ? sourceCornerBadgeLabel(mediaItem.primarySource) : null;
              const menuActions =
                mediaItem.messageId !== null
                  ? mediaMenuActions.withJump
                  : mediaMenuActions.withoutJump;
              // Slot-keyed children let LegendList recycle tile views in place instead of remounting.
              const slotKey = `${columnIndex}:${mediaItem.mediaKind}`;
              return mediaItem.mediaKind === "video" ? (
                <GalleryVideoTile
                  key={slotKey}
                  item={mediaItem}
                  tileSize={tileSize}
                  isDark={isDark}
                  accentPrimary={accentPrimary}
                  selectionMode={selectionMode}
                  selected={selected}
                  badgeLabel={badgeLabel}
                  menuActions={menuActions}
                  onPressItem={handleMediaTilePress}
                  onMenuAction={handleMediaMenuAction}
                />
              ) : (
                <GalleryImageTile
                  key={slotKey}
                  item={mediaItem}
                  tileSize={tileSize}
                  isDark={isDark}
                  accentPrimary={accentPrimary}
                  selectionMode={selectionMode}
                  selected={selected}
                  badgeLabel={badgeLabel}
                  menuActions={menuActions}
                  onPressItem={handleMediaTilePress}
                  onMenuAction={handleMediaMenuAction}
                />
              );
            })}
          </View>
        );

      case "doc-row": {
        const docItem = item.item;
        const docActionsForKind = docMenuActions[docItem.target.kind];
        return (
          <View className="px-4">
            <View
              className={
                Platform.OS === "android" ? "overflow-hidden" : "overflow-hidden bg-grouped-card"
              }
              style={groupedCardRowStyle(item.isFirst, item.isLast, isDark)}
            >
              <GalleryDocRow
                item={docItem}
                showTopBorder={!item.isFirst}
                dividerColor={dividerColor}
                isDark={isDark}
                accentPrimary={accentPrimary}
                selectionMode={selectionMode}
                selected={selectionMode && effectiveSelectedIds.has(docItem.id)}
                sourceLabel={sourceFilterLabel(docItem.primarySource)}
                nowMs={nowMs}
                locale={locale}
                menuActions={
                  docItem.messageId !== null
                    ? docActionsForKind.withJump
                    : docActionsForKind.withoutJump
                }
                onPressItem={handleDocRowPress}
                onMenuAction={handleDocMenuAction}
              />
            </View>
          </View>
        );
      }

      case "link-row": {
        const linkItem = item.item;
        return (
          <View className="px-4">
            <View
              className={
                Platform.OS === "android" ? "overflow-hidden" : "overflow-hidden bg-grouped-card"
              }
              style={groupedCardRowStyle(item.isFirst, item.isLast, isDark)}
            >
              <GalleryLinkRow
                item={linkItem}
                showTopBorder={!item.isFirst}
                dividerColor={dividerColor}
                isDark={isDark}
                accentPrimary={accentPrimary}
                selectionMode={selectionMode}
                selected={selectionMode && effectiveSelectedIds.has(linkItem.id)}
                sourceLabel={sourceFilterLabel(linkItem.primarySource)}
                nowMs={nowMs}
                locale={locale}
                menuActions={
                  linkItem.messageId !== null
                    ? linkMenuActions.withJump
                    : linkMenuActions.withoutJump
                }
                onPressItem={handleLinkRowPress}
                onMenuAction={handleLinkMenuAction}
              />
            </View>
          </View>
        );
      }
    }
  };

  const baseTopPadding = Platform.OS === "android" ? 12 : 8;
  const listTopPadding =
    Platform.OS === "android" && effectiveGlassHeaderTopInset > 0
      ? effectiveGlassHeaderTopInset + baseTopPadding
      : baseTopPadding;

  const listHeaderElement = (
    <View className="gap-3.5 pb-3.5">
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
          variant={Platform.OS === "android" ? "card" : "standalone"}
          role="tab"
          options={tabOptions}
          selected={activeTab}
          onSelect={(tab) => {
            if (tab === activeTab) return;
            void Haptics.selectionAsync().catch(() => undefined);
            setActiveTab(tab);
            if (selection.active) {
              const nextRaw: readonly ThreadGalleryItemBase[] =
                tab === "media" ? gallery.media : tab === "docs" ? gallery.docs : gallery.links;
              const nextTabHasItems = applySourceFilter(nextRaw, selectedSources).length > 0;
              setSelection(nextTabHasItems ? enterGallerySelection() : exitGallerySelection());
            }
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
    </View>
  );

  const listFooterElement = threadHistory.hasMoreHistory ? (
    <View className="items-center gap-2 px-4 pt-5">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Load earlier messages`}
        accessibilityState={{
          busy: threadHistory.loading,
          disabled: threadHistory.loading,
        }}
        disabled={threadHistory.loading}
        onPress={() => void handleLoadEarlier()}
        className={cn(
          "min-h-11 flex-row items-center justify-center gap-2 rounded-full px-5 py-2.5 active:opacity-75 disabled:opacity-60",
          Platform.OS !== "android" && "border border-border bg-grouped-card",
        )}
        style={
          Platform.OS === "android"
            ? {
                backgroundColor: isDark ? "rgba(24, 30, 44, 0.78)" : "rgba(255, 255, 255, 0.86)",
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: isDark ? "rgba(255, 255, 255, 0.18)" : "rgba(17, 17, 20, 0.12)",
              }
            : undefined
        }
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
          {threadHistory.loading ? gt`Loading earlier messages…` : gt`Load earlier messages`}
        </Text>
      </Pressable>
      {historyErrorMessage !== null ? (
        <Text accessibilityRole="alert" className="px-4 text-center text-xs text-danger-foreground">
          {historyErrorMessage}
        </Text>
      ) : null}
    </View>
  ) : historyErrorMessage !== null ? (
    <Text
      accessibilityRole="alert"
      className="px-6 pt-3.5 text-center text-xs text-danger-foreground"
    >
      {historyErrorMessage}
    </Text>
  ) : null;

  const appBar = (
    <AppBar
      title={headerTitle}
      subtitle={threadTitle ?? undefined}
      onBack={selectionMode ? handleExitSelection : handleBack}
      guardBack={selectionMode}
      actions={headerActions}
      hideBottomBorder
    />
  );

  const screenBody = (
    <ScreenContent>
      <LegendList
        renderScrollComponent={NativeScrollView}
        recycleItems
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustsScrollIndicatorInsets={Platform.OS === "ios"}
        contentInset={
          Platform.OS === "ios" ? { top: contentTopInset, bottom: scrollBottomInset } : undefined
        }
        showsVerticalScrollIndicator={false}
        className={Platform.OS === "ios" && scrollSurface ? cn(scrollSurface, "flex-1") : "flex-1"}
        contentContainerStyle={[
          scrollMaxWidth !== null
            ? { width: "100%", maxWidth: scrollMaxWidth, alignSelf: "center" as const }
            : undefined,
          {
            paddingTop: listTopPadding,
            paddingBottom:
              Math.max(insets.bottom, 20) +
              24 +
              (selectionMode ? SELECTION_BAR_SCROLL_CLEARANCE : 0),
          },
        ]}
        data={listItems}
        extraData={listExtraData}
        keyExtractor={(item) => item.key}
        getItemType={(item) => item.kind}
        estimatedItemSize={
          activeTab === "media"
            ? tileSize + GRID_GAP
            : activeTab === "docs"
              ? DOC_ROW_ESTIMATED_HEIGHT
              : LINK_ROW_ESTIMATED_HEIGHT
        }
        getFixedItemSize={getFixedItemSize}
        drawDistance={GALLERY_LIST_DRAW_DISTANCE}
        ListHeaderComponent={listHeaderElement}
        ListEmptyComponent={activeFilteredCount === 0 ? renderEmptyState() : null}
        ListFooterComponent={listFooterElement}
        renderItem={renderGalleryListItem}
      />
    </ScreenContent>
  );

  const floatingOverlays = (
    <>
      {!supportsDownloads ? (
        // Keep the iPad Share Sheet anchor mounted after handleExitSelection() unmounts GallerySelectionBar.
        <View
          collapsable={false}
          pointerEvents="none"
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          className="absolute inset-x-0 items-center"
          style={{ bottom: insets.bottom + 36 }}
        >
          <PresentationSource identifier={docsShareSourceId} pointerEvents="none">
            <View collapsable={false} pointerEvents="none" style={{ width: 44, height: 44 }} />
          </PresentationSource>
        </View>
      ) : null}

      {selectionMode ? (
        <View
          collapsable={false}
          pointerEvents="box-none"
          className="absolute inset-x-0 z-50 items-center"
          style={{
            bottom: insets.bottom + 12,
            paddingHorizontal: 14,
          }}
        >
          <View
            collapsable={false}
            className="w-full"
            style={{ maxWidth: SELECTION_BAR_MAX_WIDTH }}
            pointerEvents="box-none"
          >
            <GallerySelectionBar
              activeTab={activeTab}
              isDark={isDark}
              selectedCount={selectedCount}
              visibleCount={visibleIds.length}
              allVisibleSelected={allVisibleSelected}
              downloadableMediaCount={downloadableSelectedMedia.length}
              downloadableDocsCount={downloadableSelectedDocs.length}
              supportsDownloads={supportsDownloads}
              onCancel={handleExitSelection}
              onToggleSelectAll={() => handleToggleBatch(visibleIds)}
              onSaveMedia={handleBatchSaveMedia}
              onDownloadDocs={handleBatchDownloadDocs}
              onCopyLinks={handleBatchCopyLinks}
              onShareLinks={handleBatchShareLinks}
            />
          </View>
        </View>
      ) : null}

      <FilePreviewModal source={previewImage} onRequestClose={() => setPreviewImage(null)} />
      <BeforeAfterImageCompareModal
        visible={compareOpen}
        beforeItem={comparePair.before}
        afterItem={comparePair.after}
        onClose={() => setCompareOpen(false)}
        onOpenLivePreview={openLiveBrowserPreview}
      />
      <VideoPreviewOverlayModal
        item={activeVideo}
        onClose={() => setActiveVideo(null)}
        onOpenFile={handleOpenWorkspaceFile}
        onJumpToMessage={handleJumpToMessage}
      />
    </>
  );

  if (hostsAndroidGlassHeaderOverlay) {
    return (
      <GlassHeaderOverlayHostedContext value={true}>
        <GlassHeaderTopInsetContext value={effectiveGlassHeaderTopInset}>
          <View collapsable={false} className="relative flex-1 bg-transparent">
            {screenBody}
            <View
              pointerEvents="box-none"
              style={{ position: "absolute", top: 0, left: 0, right: 0, zIndex: 10 }}
              onLayout={(event) => {
                const next = Math.round(event.nativeEvent.layout.height);
                if (next > 0 && Math.abs(next - measuredHeaderHeight) > 1) {
                  setMeasuredHeaderHeight(next);
                }
              }}
            >
              {appBar}
            </View>
            {floatingOverlays}
          </View>
        </GlassHeaderTopInsetContext>
      </GlassHeaderOverlayHostedContext>
    );
  }

  return (
    <View collapsable={false} className="flex-1 bg-sheet android:bg-transparent">
      {appBar}
      {screenBody}
      {floatingOverlays}
    </View>
  );
}
