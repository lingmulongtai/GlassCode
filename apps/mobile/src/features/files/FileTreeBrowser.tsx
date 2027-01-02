import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { Button } from "../../components/ui/Button";
import { LegendList } from "@legendapp/list/react-native";
import type { ProjectEntry } from "@t3tools/contracts/project";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { T, useGT } from "gt-react-native";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { RefreshControl } from "../../components/ui/RefreshControl";

import { AppText as Text } from "../../components/ui/AppText";
import { GlassListSkeleton } from "../../components/ui/GlassSkeleton";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { PierreEntryIcon } from "../../components/PierreEntryIcon";
import { cn } from "../../lib/cn";
import {
  useContentBottomInset,
  useContentTopInset,
  useUnadjustedBottomInset,
} from "../../components/ui/useBarInset";
import { useGlassHeaderTopInset } from "../../components/ui/GlassHeaderOverlayContext";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  buildFileTree,
  flattenFileTree,
  type FileTreeNode,
  type VisibleFileTreeNode,
} from "./fileTree";

const fileTreeCache = new WeakMap<ReadonlyArray<ProjectEntry>, ReadonlyArray<FileTreeNode>>();
const OPTIMISTIC_SELECTION_TIMEOUT_MS = 1_000;

function cachedFileTree(entries: ReadonlyArray<ProjectEntry>): ReadonlyArray<FileTreeNode> {
  const cached = fileTreeCache.get(entries);
  if (cached !== undefined) {
    return cached;
  }
  const tree = buildFileTree(entries);
  fileTreeCache.set(entries, tree);
  return tree;
}

const ANDROID_FILE_ROW_DARK_SHADE = "rgba(10, 13, 22, 0.36)";

interface FileTreeRowHandlers {
  readonly onPressDirectory: (path: string, expand: boolean) => void;
  readonly onPreviewFile: (path: string) => void;
  readonly onPressFile: (path: string) => void;
  readonly onQuickDropFile?: (path: string) => void;
}

// Memoized on plain fields: the list renders every visible row again on each selection, and the
// tree's nodes are rebuilt with it.
const FileTreeRow = memo(function FileTreeRow(props: {
  readonly path: string;
  readonly name: string;
  readonly kind: FileTreeNode["kind"];
  readonly ignored: boolean;
  readonly depth: number;
  readonly isDark: boolean;
  readonly selected: boolean;
  readonly expanded: boolean;
  readonly loading: boolean;
  readonly canQuickDrop: boolean;
  readonly handlers: FileTreeRowHandlers;
}) {
  const { path, name, kind, handlers } = props;
  const gt = useGT();
  const isAndroid = Platform.OS === "android";

  const row = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={path}
      accessibilityState={{ selected: props.selected }}
      onPressIn={() => {
        if (kind === "file") {
          handlers.onPreviewFile(path);
        }
      }}
      onPress={() => {
        if (kind === "directory") {
          handlers.onPressDirectory(path, !props.expanded);
          return;
        }
        handlers.onPressFile(path);
      }}
      className={cn(
        isAndroid
          ? "min-h-[48px] flex-row items-center gap-2.5 pr-3 active:bg-subtle"
          : "mx-2 min-h-[46px] flex-row items-center gap-2 rounded-[12px] px-2 active:bg-subtle",
        props.selected && (isAndroid ? "bg-primary/15" : "bg-thread-selected"),
      )}
      style={{ paddingLeft: (isAndroid ? 12 : 8) + props.depth * 18 }}
    >
      {kind === "directory" ? (
        <SymbolView
          name={props.expanded ? "chevron.down" : "chevron.right"}
          size={12}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      ) : (
        <View className="w-3" />
      )}
      <PierreEntryIcon path={path} kind={kind} size={17} />
      <Text
        className={cn(
          "min-w-0 flex-1 text-sm leading-normal",
          props.selected
            ? "font-t3-bold text-thread-selected-foreground"
            : props.ignored
              ? "font-t3-medium text-foreground-tertiary android:text-foreground-muted"
              : "font-t3-medium text-foreground-secondary android:text-foreground",
        )}
        numberOfLines={1}
      >
        {name}
      </Text>
      {kind === "directory" && props.expanded && props.loading ? (
        <AppActivityIndicator size="small" accessibilityLabel={gt`Loading ${{ name }}`} />
      ) : null}
      {kind === "file" && props.canQuickDrop ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Send ${{ name }} to composer`}
          hitSlop={8}
          onPress={() => handlers.onQuickDropFile?.(path)}
          className="size-8 items-center justify-center rounded-full active:bg-subtle-strong"
        >
          <SymbolView
            name="paperplane"
            size={13}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </Pressable>
      ) : null}
    </Pressable>
  );
  if (isAndroid) {
    return (
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={16}
        blurRadius={16}
        refraction={0.18}
        shadeColor={props.isDark ? ANDROID_FILE_ROW_DARK_SHADE : undefined}
        className="mx-3 my-[3px] overflow-hidden"
      >
        {row}
      </GlassSurface>
    );
  }

  return row;
});

export function FileTreeBrowser(props: {
  readonly revealSelection: (path: string | null) => void;
  readonly expandedPaths: ReadonlySet<string>;
  readonly setExpandedPaths: (
    update: (current: ReadonlySet<string>) => ReadonlySet<string>,
  ) => void;
  readonly entries: ReadonlyArray<ProjectEntry>;
  readonly error: string | null;
  readonly isPending: boolean;
  readonly isRefreshing: boolean;
  readonly searchQuery: string;
  readonly searchResultPaths: ReadonlySet<string> | null;
  readonly searchTruncated: boolean;
  readonly selectedPath: string | null;
  readonly loadingDirectories: ReadonlySet<string>;
  readonly onLoadDirectory: (path: string, retry?: boolean) => void;
  readonly onPreviewFile?: (path: string) => void;
  readonly onRefresh: () => void;
  readonly onSelectFile: (path: string) => void;
  readonly onQuickDropFile?: (path: string) => void;
  readonly bottomPadding?: number;
}) {
  const { expandedPaths, setExpandedPaths } = props;
  const gt = useGT();
  const isAndroid = Platform.OS === "android";
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const [pendingSelection, setPendingSelection] = useState<{
    readonly path: string;
    readonly selectedPathAtPress: string | null;
  } | null>(null);
  const headerInset = useContentTopInset();
  const glassHeaderTopInset = useGlassHeaderTopInset();
  const bottomInset = useContentBottomInset();
  const androidBottomInset = useUnadjustedBottomInset();
  const {
    onLoadDirectory,
    onPreviewFile,
    onSelectFile,
    loadingDirectories,
    selectedPath: controlledSelectedPath,
  } = props;
  const pendingSelectionTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const selectedPath =
    pendingSelection?.selectedPathAtPress === controlledSelectedPath
      ? pendingSelection.path
      : controlledSelectedPath;
  const tree = cachedFileTree(props.entries);
  const visibleNodes = flattenFileTree({
    nodes: tree,
    expanded: expandedPaths,
    searchResultPaths: props.searchResultPaths,
  });

  const { revealSelection } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- expands the controlled selection's ancestor directories in the file tree state
  useEffect(() => {
    revealSelection(controlledSelectedPath);
  }, [controlledSelectedPath, revealSelection]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- requests listings for expanded directories that are not yet loaded or pending
  useEffect(() => {
    const visit = (nodes: ReadonlyArray<FileTreeNode>) => {
      for (const node of nodes) {
        if (node.kind !== "directory" || !expandedPaths.has(node.path)) continue;
        onLoadDirectory(node.path);
        visit(node.children);
      }
    };
    visit(tree);
  }, [tree, expandedPaths, onLoadDirectory]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the pending selection timer on unmount
  useEffect(
    () => () => {
      if (pendingSelectionTimeoutRef.current !== null) {
        clearTimeout(pendingSelectionTimeoutRef.current);
      }
    },
    [],
  );

  const toggleDirectory = (path: string, expand: boolean) => {
    if (expand) onLoadDirectory(path, true);
    setExpandedPaths((current) => {
      const next = new Set(current);
      if (!expand) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };
  const handleSelectFile = (path: string) => {
    if (pendingSelectionTimeoutRef.current !== null) {
      clearTimeout(pendingSelectionTimeoutRef.current);
    }
    setPendingSelection({
      path,
      selectedPathAtPress: controlledSelectedPath,
    });
    pendingSelectionTimeoutRef.current = setTimeout(() => {
      pendingSelectionTimeoutRef.current = null;
      setPendingSelection((current) => (current?.path === path ? null : current));
    }, OPTIMISTIC_SELECTION_TIMEOUT_MS);
    onSelectFile(path);
  };
  const handlers: FileTreeRowHandlers = {
    onPressDirectory: toggleDirectory,
    onPreviewFile: (path) => onPreviewFile?.(path),
    onPressFile: handleSelectFile,
    ...(props.onQuickDropFile ? { onQuickDropFile: props.onQuickDropFile } : {}),
  };
  const handlersRef = useRef(handlers);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed handlers to a ref that the rows' stable handlers call
  useLayoutEffect(() => {
    handlersRef.current = handlers;
  });
  const [rowHandlers] = useState<FileTreeRowHandlers>(() => ({
    onPressDirectory: (path, expand) => handlersRef.current.onPressDirectory(path, expand),
    onPreviewFile: (path) => handlersRef.current.onPreviewFile(path),
    onPressFile: (path) => handlersRef.current.onPressFile(path),
    onQuickDropFile: (path) => handlersRef.current.onQuickDropFile?.(path),
  }));
  const canQuickDrop = props.onQuickDropFile !== undefined;
  const renderItem = ({ item }: { readonly item: VisibleFileTreeNode }) => (
    <FileTreeRow
      path={item.node.path}
      name={item.node.name}
      kind={item.node.kind}
      ignored={item.node.ignored === true}
      depth={item.depth}
      isDark={isDark}
      selected={item.node.kind === "file" && item.node.path === selectedPath}
      expanded={
        props.searchResultPaths !== null
          ? item.node.kind === "directory"
          : expandedPaths.has(item.node.path)
      }
      loading={loadingDirectories.has(item.node.path)}
      canQuickDrop={canQuickDrop}
      handlers={rowHandlers}
    />
  );

  const extraData = { expandedPaths, loadingDirectories, selectedPath, isDark, canQuickDrop };

  const headerNotices =
    (props.error && props.entries.length > 0) || props.searchTruncated ? (
      <>
        {props.error && props.entries.length > 0 ? (
          isAndroid ? (
            <GlassSurface
              tuningGroup="containers"
              backdropChannel="wallpaper"
              cornerRadius={14}
              blurRadius={14}
              refraction={0.16}
              shadeColor={isDark ? ANDROID_FILE_ROW_DARK_SHADE : undefined}
              className="mx-3 my-1.5 px-3.5 py-2.5"
            >
              <Text accessibilityRole="alert" className="text-xs text-foreground-secondary">
                {props.error}
              </Text>
            </GlassSurface>
          ) : (
            <Text accessibilityRole="alert" className="mx-4 my-2 text-xs text-foreground-muted">
              {props.error}
            </Text>
          )
        ) : null}
        {props.searchTruncated ? (
          isAndroid ? (
            <GlassSurface
              tuningGroup="containers"
              backdropChannel="wallpaper"
              cornerRadius={14}
              blurRadius={14}
              refraction={0.16}
              shadeColor={isDark ? ANDROID_FILE_ROW_DARK_SHADE : undefined}
              className="mx-3 my-1.5 px-3.5 py-2.5"
            >
              <Text className="text-xs text-foreground-secondary">
                <T>More search results available. Refine your search to see them.</T>
              </Text>
            </GlassSurface>
          ) : (
            <Text className="mx-4 my-2 text-xs text-foreground-muted">
              <T>More search results available. Refine your search to see them.</T>
            </Text>
          )
        ) : null}
      </>
    ) : null;

  const emptyStateBody =
    props.error && props.entries.length === 0 ? (
      <>
        <Text className="text-sm font-t3-bold text-foreground">
          <T>Files unavailable</T>
        </Text>
        <Text
          accessibilityRole="alert"
          className="mt-1 text-xs leading-normal text-foreground-muted android:text-foreground-secondary"
        >
          {props.error}
        </Text>
        <View className="mt-3">
          <Button
            label={gt`Try again`}
            tone="secondary"
            onPress={props.onRefresh}
            disabled={props.isPending}
          />
        </View>
      </>
    ) : props.isPending ? (
      isAndroid ? (
        <GlassListSkeleton count={5} />
      ) : (
        <AppActivityIndicator size="small" />
      )
    ) : (
      <>
        <Text className="text-sm font-t3-bold text-foreground">
          <T>No files found</T>
        </Text>
        <Text className="mt-1 text-xs leading-normal text-foreground-muted android:text-foreground-secondary">
          {props.searchQuery.trim().length > 0
            ? gt`Try a different search.`
            : gt`The workspace is empty.`}
        </Text>
      </>
    );

  // Keep the list as direct screen content so UIKit can apply header insets.
  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      nestedScrollEnabled={false}
      contentInset={{ top: headerInset, bottom: bottomInset }}
      alwaysBounceVertical
      className="flex-1"
      data={visibleNodes}
      keyExtractor={(item) => item.node.path}
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustsScrollIndicatorInsets
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      estimatedItemSize={isAndroid ? 54 : 46}
      recycleItems
      maintainVisibleContentPosition
      extraData={extraData}
      contentContainerStyle={{
        paddingTop: 8 + glassHeaderTopInset,
        paddingBottom: 8 + (props.bottomPadding ?? androidBottomInset),
      }}
      refreshControl={
        <RefreshControl
          refreshing={props.isRefreshing}
          progressViewOffset={
            isAndroid && glassHeaderTopInset > 0 ? glassHeaderTopInset : undefined
          }
          onRefresh={props.onRefresh}
        />
      }
      renderItem={renderItem}
      ListHeaderComponent={headerNotices}
      ListEmptyComponent={
        isAndroid && !props.isPending ? (
          <GlassSurface
            tuningGroup="containers"
            backdropChannel="wallpaper"
            cornerRadius={22}
            blurRadius={16}
            refraction={0.18}
            shadeColor={isDark ? ANDROID_FILE_ROW_DARK_SHADE : undefined}
            className="mx-3 mt-2 p-5"
          >
            {emptyStateBody}
          </GlassSurface>
        ) : (
          <View className="px-4 py-5">{emptyStateBody}</View>
        )
      }
    />
  );
}
