import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { adjacentGroupMembers } from "@t3tools/client-runtime/state/thread-groups";
import { threadArrangementPreviewTops } from "@t3tools/client-runtime/state/thread-order";
import {
  getThreadListOrderedSection,
  partitionThreadList,
  THREAD_LIST_SETTLED_INITIAL_COUNT,
  THREAD_LIST_SETTLED_PAGE_COUNT,
  threadListInboxReturns,
} from "@t3tools/client-runtime/state/thread-list";
import {
  sortInboxThreadsByReturn,
  sortWorkingThreadsBySend,
} from "@t3tools/client-runtime/state/thread-inbox";
import { msg, part, plural, T, useGT, useMessages } from "gt-react-native";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
} from "react-native-gesture-handler";
import Reanimated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { threadDragGapOffset } from "./threadDragGap";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { BottomSheetContext } from "../../components/ui/BottomSheetContext";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { OverlayPortal } from "../../components/ui/OverlayPortal";
import { RoutedFormSheetContext } from "../../components/ui/RoutedFormSheetContext";
import { resolveAndroidSheetMaxWidth } from "../../components/ui/androidSheetMotion";
import { resolveAndroidSheetGlassScrimColor } from "../../components/ui/sheetGlassScrim";
import { useHeaderCornerRadius } from "../../components/ui/splitHeaderCorners";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { useHardwareBack } from "../../lib/backHandler";
import { scaleAnimationDuration, scaleSpringConfig } from "../../lib/liquidGlass";
import { pulseNativeGlassBackdrop } from "../../native/T3LiquidGlass";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { deriveThreadArrangementSizing } from "../../lib/layout";
import { environmentServerConfigsAtom } from "../../state/server";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import {
  steadyNavigationThreadShellsAtom,
  steadyShellsHoldingAtom,
  useLiveThreadRows,
} from "../../state/threads";
import { sortSettledThreads } from "@t3tools/client-runtime/state/thread-sort";
import {
  showMoreOlderSettled,
  useOlderSettledShelf,
  useOlderSettledShelfGrowth,
} from "../../state/olderSettledShelf";
import {
  pendingThreadOrderAtom,
  threadDropBusyAtom,
  threadArrangementOpenAtom,
} from "../../state/thread-order";
import { queuedThreadKeysAtom } from "../../state/use-thread-outbox";
import { useThreadListActions } from "../home/useThreadListActions";
import {
  createThreadMovePlanner,
  threadDragAction,
  type ThreadMoveDestination,
} from "./threadOrder";
import { useThreadListNow } from "./use-thread-list-now";
import { useThreadListShelfPreferences } from "./use-thread-list-shelf-preferences";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

const keyOf = (thread: EnvironmentThreadShell) => scopedThreadKey(thread.environmentId, thread.id);
type Section = "pinned" | "active" | "snoozed" | "settled";
type Destination = Exclude<ThreadMoveDestination, string>;
type Row = {
  key: string;
  section: Section;
  thread?: EnvironmentThreadShell;
  /** The Settled section's "Show more" row. */
  more?: true;
  offset: number;
  height: number;
};
type Drag = {
  orderVersion: string;
  sourceSection: Section;
  thread: EnvironmentThreadShell;
  startY: number;
  translation: number;
  destination: Destination | null;
  orderKeys?: ReadonlyMap<string, string> | undefined;
};

const SECTION_LABELS = {
  pinned: msg({ context: "thread list section" })`Pinned`,
  active: msg({ context: "thread list section" })`Active`,
  snoozed: msg({ context: "thread list section" })`Snoozed`,
  settled: msg({ context: "thread list section" })`Settled`,
} as const;

const ARRANGEMENT_ROW_SPRING = {
  damping: 26,
  stiffness: 380,
  mass: 0.75,
  reduceMotion: ReduceMotion.System,
} as const;

const ARRANGEMENT_SHEET_SPRING = {
  damping: 28,
  stiffness: 340,
  mass: 0.88,
  reduceMotion: ReduceMotion.Never,
} as const;

const ARRANGEMENT_SCRIM_TIMING = {
  duration: 200,
  easing: Easing.out(Easing.quad),
  reduceMotion: ReduceMotion.Never,
} as const;

const ARRANGEMENT_REDUCED_TIMING = {
  duration: 140,
  easing: Easing.out(Easing.quad),
  reduceMotion: ReduceMotion.Never,
} as const;

function pulseArrangementBackdrop(durationMs: number) {
  pulseNativeGlassBackdrop(durationMs);
}

function ArrangementRow(props: {
  height: number;
  offset: number;
  lifted: boolean;
  dragging: boolean;
  children: ReactNode;
}) {
  const { dragging, offset, lifted } = props;
  const isAndroid = Platform.OS === "android";
  const animationSpeed = useAppAnimationSpeed();
  const rowSpring = scaleSpringConfig(ARRANGEMENT_ROW_SPRING, animationSpeed);
  const rowTimingDuration = scaleAnimationDuration(160, animationSpeed);
  const style = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: dragging
          ? isAndroid
            ? withSpring(offset, rowSpring)
            : withTiming(offset, { duration: rowTimingDuration, reduceMotion: ReduceMotion.System })
          : offset,
      },
    ],
    opacity: lifted ? 0 : 1,
  }));
  return (
    <Reanimated.View
      style={[{ height: props.height }, style]}
      className="flex-row items-center border-b border-border-subtle px-5"
    >
      {props.children}
    </Reanimated.View>
  );
}

function DragHandle(props: {
  title: string;
  disabled: boolean;
  onStart: () => void;
  onMove: (translation: number) => void;
  onEnd: (cancelled: boolean) => void;
  onStep: (direction: "up" | "down") => void;
  sectionActions: readonly { name: "pinned" | "active" | "settled"; label: string }[];
  onSectionMove: (section: "pinned" | "active" | "settled") => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
}) {
  const gt = useGT();
  const latest = useRef(props);
  /* oxlint-disable react/refs -- The pan gesture captures its callbacks once per `disabled` change; they read the latest handlers when native gesture events fire. */
  latest.current = props;
  const gesture = useMemo(
    () =>
      // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a gesture factory, not a React component.
      Gesture.Pan()
        .enabled(!props.disabled)
        .minDistance(0)
        .shouldCancelWhenOutside(false)
        .runOnJS(true)
        .onStart(() => latest.current.onStart())
        .onUpdate((event) => latest.current.onMove(event.translationY))
        .onEnd((event) => latest.current.onMove(event.translationY))
        .onFinalize((_, success) => latest.current.onEnd(!success)),
    [props.disabled, latest],
  );
  /* oxlint-enable react/refs */
  return (
    <GestureDetector gesture={gesture}>
      <View
        collapsable={false}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={gt`Reorder ${{ title: props.title }}`}
        accessibilityHint={gt`Move up and Move down reorder within this section. Other actions move between sections.`}
        accessibilityState={{ disabled: props.disabled }}
        accessibilityActions={[
          ...props.sectionActions,
          ...(props.canMoveUp ? [{ name: "decrement", label: gt`Move up` }] : []),
          ...(props.canMoveDown ? [{ name: "increment", label: gt`Move down` }] : []),
        ]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (props.disabled) return;
          const sectionAction = props.sectionActions.find(
            (action) => action.name === nativeEvent.actionName,
          );
          if (sectionAction) props.onSectionMove(sectionAction.name);
          if (nativeEvent.actionName === "decrement" && props.canMoveUp) props.onStep("up");
          if (nativeEvent.actionName === "increment" && props.canMoveDown) props.onStep("down");
        }}
        style={{
          width: 48,
          height: 48,
          alignItems: "center",
          justifyContent: "center",
          opacity: props.disabled ? 0.3 : 1,
        }}
      >
        <SymbolView
          name="line.3.horizontal"
          size={22}
          tintColorClassName="accent-foreground-muted"
        />
      </View>
    </GestureDetector>
  );
}

function ThreadArrangementSheet(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onExited?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { appearance, themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const radius = useHeaderCornerRadius();
  const scrimColor = resolveAndroidSheetGlassScrimColor(isDark);
  const { fontScale, height: windowHeight, width: windowWidth } = useWindowDimensions();
  const tabletMaxWidth = resolveAndroidSheetMaxWidth(windowWidth);
  const reduceMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const sheetHeight = Math.max(320, Math.round(windowHeight * 0.92));
  const sheetTranslateY = useSharedValue(
    Platform.OS === "android" && !reduceMotion ? sheetHeight : 0,
  );
  const sheetOpacity = useSharedValue(Platform.OS === "android" && reduceMotion ? 0 : 1);
  const scrimOpacity = useSharedValue(Platform.OS === "android" ? 0 : 1);
  const dragStartY = useSharedValue(0);
  const sheetHeightSv = useSharedValue(sheetHeight);
  const reduceMotionSv = useSharedValue(reduceMotion);
  const animationSpeedSv = useSharedValue(animationSpeed);
  const onExitedRef = useRef(props.onExited);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps exit callback and sheet geometry fresh for UI-thread spring worklets
  useLayoutEffect(() => {
    onExitedRef.current = props.onExited;
    sheetHeightSv.set(sheetHeight);
    reduceMotionSv.set(reduceMotion);
    animationSpeedSv.set(animationSpeed);
  }, [
    animationSpeed,
    animationSpeedSv,
    props.onExited,
    reduceMotion,
    reduceMotionSv,
    sheetHeight,
    sheetHeightSv,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active Android sheet slide/scrim animations on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(sheetTranslateY);
      cancelAnimation(sheetOpacity);
      cancelAnimation(scrimOpacity);
    },
    [scrimOpacity, sheetOpacity, sheetTranslateY],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animates the Android glass sheet slab and independent scrim on open/close
  useLayoutEffect(() => {
    if (Platform.OS !== "android") return;
    const currentSpeed = animationSpeedSv.get();
    const scrimTiming = {
      ...ARRANGEMENT_SCRIM_TIMING,
      duration: scaleAnimationDuration(ARRANGEMENT_SCRIM_TIMING.duration, currentSpeed),
    };
    const reducedTiming = {
      ...ARRANGEMENT_REDUCED_TIMING,
      duration: scaleAnimationDuration(ARRANGEMENT_REDUCED_TIMING.duration, currentSpeed),
    };
    const sheetSpring = scaleSpringConfig(ARRANGEMENT_SHEET_SPRING, currentSpeed);
    pulseNativeGlassBackdrop(scaleAnimationDuration(480, currentSpeed));
    cancelAnimation(sheetTranslateY);
    cancelAnimation(sheetOpacity);
    cancelAnimation(scrimOpacity);
    const notifyExited = () => onExitedRef.current?.();
    if (props.open) {
      scrimOpacity.set(withTiming(1, scrimTiming));
      if (reduceMotion) {
        sheetTranslateY.set(0);
        sheetOpacity.set(withTiming(1, reducedTiming));
      } else {
        sheetOpacity.set(1);
        sheetTranslateY.set(withSpring(0, sheetSpring));
      }
      return;
    }
    scrimOpacity.set(withTiming(0, scrimTiming));
    if (reduceMotion) {
      sheetOpacity.set(
        withTiming(0, reducedTiming, (finished) => {
          if (finished) runOnJS(notifyExited)();
        }),
      );
      return;
    }
    sheetTranslateY.set(
      withSpring(sheetHeightSv.get(), { ...sheetSpring, overshootClamping: true }, (finished) => {
        if (finished) runOnJS(notifyExited)();
      }),
    );
  }, [
    animationSpeedSv,
    props.open,
    reduceMotion,
    scrimOpacity,
    sheetHeightSv,
    sheetOpacity,
    sheetTranslateY,
  ]);

  const { onClose } = props;
  useHardwareBack(Platform.OS === "android" && props.open, () => {
    onClose();
    return true;
  });
  const headerDismissGesture = usePanGesture({
    enabled: Platform.OS === "android" && props.open,
    activeOffsetY: 8,
    failOffsetX: [-24, 24],
    onActivate: () => {
      "worklet";
      cancelAnimation(sheetTranslateY);
      dragStartY.set(sheetTranslateY.get());
      runOnJS(pulseArrangementBackdrop)(
        Math.max(600, scaleAnimationDuration(600, animationSpeedSv.get())),
      );
    },
    onUpdate: (event) => {
      "worklet";
      const maxOffset = sheetHeightSv.get();
      const next = Math.max(0, Math.min(maxOffset, dragStartY.get() + event.translationY));
      sheetTranslateY.set(next);
      scrimOpacity.set(Math.max(0, 1 - next / Math.max(1, maxOffset)));
    },
    onDeactivate: (event) => {
      "worklet";
      const currentSpeed = animationSpeedSv.get();
      const scrimTiming = {
        ...ARRANGEMENT_SCRIM_TIMING,
        duration: scaleAnimationDuration(ARRANGEMENT_SCRIM_TIMING.duration, currentSpeed),
      };
      const reducedTiming = {
        ...ARRANGEMENT_REDUCED_TIMING,
        duration: scaleAnimationDuration(ARRANGEMENT_REDUCED_TIMING.duration, currentSpeed),
      };
      const maxOffset = sheetHeightSv.get();
      const current = sheetTranslateY.get();
      const shouldDismiss =
        !event.canceled && (event.velocityY > 650 || current > maxOffset * 0.28);
      runOnJS(pulseArrangementBackdrop)(scaleAnimationDuration(440, currentSpeed));
      if (shouldDismiss) {
        scrimOpacity.set(withTiming(0, scrimTiming));
        if (reduceMotionSv.get()) {
          sheetOpacity.set(
            withTiming(0, reducedTiming, (finished) => {
              if (finished) runOnJS(onClose)();
            }),
          );
        } else {
          const velocity = Math.min(4_500, Math.max(0, event.velocityY));
          sheetTranslateY.set(
            withSpring(
              maxOffset,
              scaleSpringConfig(
                { ...ARRANGEMENT_SHEET_SPRING, velocity, overshootClamping: true },
                currentSpeed,
              ),
              (finished) => {
                if (finished) runOnJS(onClose)();
              },
            ),
          );
        }
        return;
      }
      scrimOpacity.set(withTiming(1, scrimTiming));
      const velocity = event.canceled ? 0 : Math.min(4_500, Math.max(-4_500, event.velocityY));
      sheetTranslateY.set(
        withSpring(0, scaleSpringConfig({ ...ARRANGEMENT_SHEET_SPRING, velocity }, currentSpeed)),
      );
    },
  });

  const androidScrimStyle = useAnimatedStyle(() => ({
    opacity: scrimOpacity.value,
  }));

  const androidSheetStyle = useAnimatedStyle(() => ({
    opacity: sheetOpacity.value,
    transform: [{ translateY: sheetTranslateY.value }],
  }));
  const { rowHeight, headerHeight } = deriveThreadArrangementSizing({
    baseFontSize: appearance.baseFontSize,
    fontScale,
  });
  const threads = useAtomValue(steadyNavigationThreadShellsAtom);
  const configs = useAtomValue(environmentServerConfigsAtom);
  const listEnvironments = useAtomValue(threadListEnvironmentsAtom);
  const queuedThreadKeys = useAtomValue(queuedThreadKeysAtom);
  const pendingOrder = useAtomValue(pendingThreadOrderAtom);
  const dropBusy = useAtomValue(threadDropBusyAtom);
  // Moves plan from the server's rows, so the sheet lists them as they come.
  useLiveThreadRows();
  const holdingRows = useAtomValue(steadyShellsHoldingAtom);
  const { moveThread } = useThreadListActions();
  const { workingShelfEnabled, projectFoldersEnabled } = useThreadListShelfPreferences();
  const now = useThreadListNow(threads);
  const [expanded, setExpanded] = useState({ snoozed: false, settled: false });
  const [settledVisibleCount, setSettledVisibleCount] = useState(THREAD_LIST_SETTLED_INITIAL_COUNT);
  // Older settled threads load in pages, as in the thread list.
  const olderSettledShelf = useOlderSettledShelf({
    scopes: [...configs.keys()].map((environmentId) => ({ environmentId, projectIds: null })),
    expanded: expanded.settled,
    visibleCount: settledVisibleCount,
  });
  const sections = useMemo(() => {
    const shared = {
      threads,
      now,
      queuedThreadKeys,
      pendingOrder,
    };
    const pinned = getThreadListOrderedSection({ ...shared, section: "pinned" });
    const active = getThreadListOrderedSection({ ...shared, section: "active" });
    // Unpinned members of a pinned group list under it, as in the thread list, with no place to arrange.
    const followers = partitionThreadList({ threads, now, queuedThreadKeys }).pinnedThreads.filter(
      (thread) => thread.pinnedAt == null,
    );
    const visible = new Set([...pinned, ...active, ...followers].map(keyOf));
    const parked = threads.filter(
      (thread) => thread.archivedAt === null && !visible.has(keyOf(thread)),
    );
    return {
      pinned: adjacentGroupMembers([...pinned, ...followers]),
      arrangeablePinned: pinned,
      followers,
      active: projectFoldersEnabled
        ? sortWorkingThreadsBySend(active)
        : workingShelfEnabled
          ? sortInboxThreadsByReturn(active, threadListInboxReturns.returnedAt, threads)
          : active,
      snoozed: parked.filter((thread) => effectiveSnoozed(thread, { now })),
      settled: sortSettledThreads(parked.filter((thread) => !effectiveSnoozed(thread, { now }))),
    };
  }, [threads, now, queuedThreadKeys, pendingOrder, workingShelfEnabled, projectFoldersEnabled]);
  const listedSettled = sections.settled.filter(olderSettledShelf.isListed);
  const olderSettledFailed = useOlderSettledShelfGrowth(olderSettledShelf, listedSettled);
  const visibleSettled = listedSettled.slice(0, settledVisibleCount);
  const settledCount = sections.settled.length + olderSettledShelf.unloadedCount(threads);
  const activeAutoSorted = workingShelfEnabled || projectFoldersEnabled;
  const planners = useMemo(() => {
    const planner = (section: "pinned" | "active") =>
      createThreadMovePlanner({
        ordered: section === "pinned" ? sections.arrangeablePinned : sections.active,
        allThreads: threads,
        section,
        reorderableEnvironmentIds:
          section === "pinned"
            ? listEnvironments.pinReorderEnvironmentIds
            : activeAutoSorted
              ? new Set()
              : listEnvironments.activeReorderEnvironmentIds,
      });
    return { pinned: planner("pinned"), active: planner("active") };
  }, [sections, threads, listEnvironments, activeAutoSorted]);
  const rows = useMemo(() => {
    const result: Row[] = [];
    let offset = 0;
    for (const section of ["pinned", "active", "snoozed", "settled"] as const) {
      if (section === "snoozed" && sections[section].length === 0) continue;
      result.push({ key: section, section, offset, height: headerHeight });
      offset += headerHeight;
      if ((section === "snoozed" || section === "settled") && !expanded[section]) continue;
      for (const thread of section === "settled" ? visibleSettled : sections[section]) {
        result.push({ key: keyOf(thread), section, thread, offset, height: rowHeight });
        offset += rowHeight;
      }
      if (section === "settled" && settledCount > visibleSettled.length) {
        result.push({ key: "settled-more", section, more: true, offset, height: rowHeight });
        offset += rowHeight;
      }
    }
    return result;
  }, [sections, expanded, visibleSettled, settledCount, rowHeight, headerHeight]);
  const list = useRef<LegendListRef>(null);
  const geometry = useRef({ height: 0, offset: 0 });
  const drag = useRef<Drag | null>(null);
  const frame = useRef<number | null>(null);
  const lastFrameTime = useRef(0);
  const [preview, setPreview] = useState<Drag | null>(null);
  const [translateY] = useState(() => new Animated.Value(0));
  const latest = useRef({ rows, planners, configs, moveThread, activeAutoSorted });
  latest.current = { rows, planners, configs, moveThread, activeAutoSorted };

  function stop() {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    drag.current = null;
    setPreview(null);
  }
  const orderVersion = rows
    .map(
      (row) => `${row.key}:${row.height}:${row.thread?.pinOrderKey}:${row.thread?.activeOrderKey}`,
    )
    .join("|");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the in-progress drag gesture when the thread order changes underneath it
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- A changed thread order cancels the in-progress drag and clears its preview; stop only touches refs and state setters.
    stop();
  }, [orderVersion]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the pending drag animation frame on unmount
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );

  function update(translation: number, rearm = true) {
    const current = drag.current;
    if (current === null) return;
    current.translation = translation;
    const { height, offset } = geometry.current;
    const y = current.startY + translation;
    translateY.setValue(Math.max(0, Math.min(height - rowHeight, y - rowHeight / 2)));
    const contentY = Math.max(0, y + offset);
    const target =
      latest.current.rows.find((row) => contentY < row.offset + row.height) ??
      latest.current.rows.at(-1);
    let destination: Destination | null = null;
    let assignments: ReturnType<typeof planners.pinned> = null;
    if (
      target &&
      y >= 0 &&
      y <= height &&
      (target.section === "pinned" || target.section === "active" || target.section === "settled")
    ) {
      // A follower holds no place, so a drop on it lands after the pin above it.
      const anchor =
        target.section === "pinned" && target.thread && target.thread.pinnedAt == null
          ? latest.current.rows.findLast(
              (row) => row.thread?.pinnedAt != null && row.offset < target.offset,
            )
          : undefined;
      const candidate: Destination = anchor
        ? { section: "pinned", targetId: anchor.key, placement: "after" }
        : {
            section: target.section,
            targetId: target.thread ? target.key : null,
            placement:
              !target.thread || contentY < target.offset + target.height / 2 ? "before" : "after",
          };
      if (
        target.section === "settled" ||
        (target.section === "active" && latest.current.activeAutoSorted)
      ) {
        if (
          current.sourceSection !== target.section &&
          latest.current.configs.has(current.thread.environmentId)
        )
          destination = { section: target.section, targetId: null, placement: "before" };
      } else {
        assignments = latest.current.planners[target.section](keyOf(current.thread), candidate);
        if (assignments) destination = candidate;
      }
    }
    if (
      current.destination?.targetId !== destination?.targetId ||
      current.destination?.section !== destination?.section ||
      current.destination?.placement !== destination?.placement
    ) {
      current.destination = destination;
      const orderKeys = assignments
        ? new Map(assignments.map(({ id, orderKey }) => [id, orderKey]))
        : undefined;
      setPreview({ ...current, orderKeys });
    }
    if (rearm) armAutoscroll();
  }
  function nextScrollOffset(dt: number) {
    const bounds = geometry.current;
    const current = drag.current;
    if (!current) return bounds.offset;
    const y = current.startY + current.translation;
    const speed =
      y < 48
        ? -Math.min(1, (48 - y) / 48)
        : y > bounds.height - 48
          ? Math.min(1, (y - bounds.height + 48) / 48)
          : 0;
    const tail = latest.current.rows.at(-1);
    const maximum = Math.max(0, (tail ? tail.offset + tail.height : 0) - bounds.height);
    return Math.max(0, Math.min(maximum, bounds.offset + speed * dt * 0.5));
  }
  function armAutoscroll() {
    // Geometry can also leave an offset out of range with a neutral finger.
    if (frame.current !== null || nextScrollOffset(1) === geometry.current.offset) return;
    lastFrameTime.current = performance.now();
    frame.current = requestAnimationFrame(tick);
  }
  function tick() {
    frame.current = null;
    const current = drag.current;
    if (!current) return;
    const timestamp = performance.now();
    const dt = Math.min(timestamp - lastFrameTime.current, 32);
    lastFrameTime.current = timestamp;
    const bounds = geometry.current;
    const offset = nextScrollOffset(dt);
    if (offset !== bounds.offset) {
      bounds.offset = offset;
      list.current?.scrollToOffset({ offset, animated: false });
      update(current.translation, false);
    }
    if (frame.current === null && nextScrollOffset(1) !== bounds.offset)
      frame.current = requestAnimationFrame(tick);
  }
  function start(row: Row) {
    if (!row.thread || preview !== null) return;
    drag.current = {
      orderVersion,
      sourceSection: row.section,
      thread: row.thread,
      startY: row.offset + row.height / 2 - geometry.current.offset,
      translation: 0,
      destination: null,
    };
    setPreview({ ...drag.current });
    update(0);
  }
  const visiblePreview = preview?.orderVersion === orderVersion ? preview : null;
  const sourceRow = visiblePreview
    ? rows.find((row) => row.key === keyOf(visiblePreview.thread))
    : undefined;
  const destination = visiblePreview?.destination;
  const targetRow = destination
    ? rows.find(
        (row) =>
          row.section === destination.section &&
          row.key === (destination.targetId ?? destination.section),
      )
    : undefined;
  const previewTops =
    sourceRow?.thread && destination?.section
      ? threadArrangementPreviewTops({
          sections,
          threads,
          source: sourceRow.thread,
          section: destination.section,
          keys: visiblePreview?.orderKeys ?? new Map(),
          now,
          boringSidebarEnabled: projectFoldersEnabled,
          workingShelfEnabled,
          returnedAt: threadListInboxReturns.returnedAt,
          headerHeight,
          rowHeight,
        })
      : undefined;
  const insertionOffset = targetRow
    ? targetRow.offset +
      (!targetRow.thread || destination?.placement === "after" ? targetRow.height : 0)
    : sourceRow?.offset;
  const sheetBody = (
    <>
      <GestureDetector gesture={headerDismissGesture}>
        <View collapsable={false}>
          <SheetHeader
            presentation="inline"
            title={gt`Arrange threads`}
            onClose={props.onClose}
            accessibilityLabel={gt`Close arrange threads`}
          />
        </View>
      </GestureDetector>
      <Text className="px-5 pb-3 text-sm text-foreground-muted">
        <T>Drag to reorder, pin, or settle. Changes save when you drop.</T>
      </Text>
      <View
        onLayout={(event) => {
          geometry.current.height = event.nativeEvent.layout.height;
          armAutoscroll();
        }}
        className="flex-1"
        style={{ overflow: "hidden" }}
      >
        {/* oxlint-disable-next-line t3code/require-registered-list-scroll -- A full-screen Modal with an inline header; there is no navigation header to register with. */}
        <LegendList
          ref={list}
          data={rows}
          keyExtractor={(row) => row.key}
          extraData={{
            visiblePreview,
            insertionOffset,
            previewTops,
            dropBusy,
            pendingOrder,
            listEnvironments,
            planners,
            configs,
            activeAutoSorted,
          }}
          // Rows hold their drag gesture, so each keeps its own view.
          recycleItems={false}
          scrollEnabled={visiblePreview === null}
          onScroll={(event) => {
            geometry.current.offset = event.nativeEvent.contentOffset.y;
            armAutoscroll();
          }}
          scrollEventThrottle={16}
          getFixedItemSize={(row) => row.height}
          renderItem={({ item }) => {
            const thread = item.thread;
            const previewTop = item.key === sourceRow?.key ? undefined : previewTops?.get(item.key);
            const planner =
              item.section === "pinned" || item.section === "active"
                ? planners[item.section]
                : null;
            const configLoaded = thread ? configs.has(thread.environmentId) : false;
            const sectionActions = thread
              ? (["pinned", "active", "settled"] as const).flatMap<{
                  name: "pinned" | "active" | "settled";
                  label: string;
                }>((section) => {
                  if (section === item.section) return [];
                  const label = threadDragAction(item.section, section, m);
                  if (!label) return [];
                  if (section === "settled" || (section === "active" && activeAutoSorted))
                    return configLoaded ? [{ name: section, label }] : [];
                  if (
                    ((section === "pinned" || thread.pinnedAt != null) && !configLoaded) ||
                    (section === "active" && item.section === "settled" && !configLoaded) ||
                    (section === "active" && item.section === "snoozed" && !configLoaded)
                  )
                    return [];
                  return planners[section](item.key, {
                    section,
                    targetId: null,
                    placement: "before",
                  })
                    ? [{ name: section, label }]
                    : [];
                })
              : [];
            return (
              // A translated row must not carry its old transform into its new list slot.
              <ArrangementRow
                key={item.offset}
                height={item.height}
                dragging={visiblePreview !== null}
                lifted={item.key === sourceRow?.key}
                offset={
                  previewTop !== undefined
                    ? previewTop - item.offset
                    : sourceRow && insertionOffset !== undefined
                      ? threadDragGapOffset(
                          item.offset,
                          sourceRow.offset,
                          sourceRow.height,
                          insertionOffset,
                        )
                      : 0
                }
              >
                {thread ? (
                  <>
                    <Text numberOfLines={2} className="flex-1 text-base">
                      {thread.title}
                    </Text>
                    <DragHandle
                      title={thread.title}
                      disabled={
                        dropBusy ||
                        pendingOrder !== null ||
                        holdingRows ||
                        (item.section === "pinned" && thread.pinnedAt == null) ||
                        (!listEnvironments.pinReorderEnvironmentIds.has(thread.environmentId) &&
                          !listEnvironments.activeReorderEnvironmentIds.has(thread.environmentId))
                      }
                      sectionActions={sectionActions}
                      onSectionMove={(section) => {
                        void moveThread(
                          thread,
                          {
                            section,
                            targetId: null,
                            placement: "before",
                          },
                          section === "active" && activeAutoSorted
                            ? { skipActiveReorder: true }
                            : undefined,
                        );
                      }}
                      canMoveUp={planner?.(item.key, "up") != null}
                      canMoveDown={planner?.(item.key, "down") != null}
                      onStep={(direction) => {
                        void moveThread(thread, direction);
                      }}
                      onStart={() => start(item)}
                      onMove={update}
                      onEnd={(cancelled) => {
                        const current = drag.current;
                        if (cancelled || !current?.destination) {
                          stop();
                          return;
                        }
                        if (frame.current !== null) cancelAnimationFrame(frame.current);
                        frame.current = null;
                        drag.current = null;
                        void moveThread(
                          current.thread,
                          current.destination,
                          current.destination.section === "active" &&
                            latest.current.activeAutoSorted
                            ? { skipActiveReorder: true }
                            : undefined,
                        ).finally(stop);
                      }}
                    />
                  </>
                ) : item.more ? (
                  <Pressable
                    disabled={olderSettledShelf.loading}
                    className="flex-1 justify-center self-stretch"
                    onPress={() =>
                      showMoreOlderSettled(olderSettledShelf, olderSettledFailed, () =>
                        setSettledVisibleCount((count) => count + THREAD_LIST_SETTLED_PAGE_COUNT),
                      )
                    }
                  >
                    <Text className="text-sm text-foreground-muted">
                      {olderSettledShelf.loading
                        ? gt({ context: "older threads are loading" })`Loading`
                        : olderSettledFailed
                          ? gt`Could not load older threads. Retry`
                          : gt`${plural(
                              { count: settledCount - visibleSettled.length },
                              {
                                one: part`Show more (${{ count: settledCount - visibleSettled.length }} settled hidden)`,
                                other: part`Show more (${{ count: settledCount - visibleSettled.length }} settled hidden)`,
                              },
                            )}`}
                    </Text>
                  </Pressable>
                ) : (
                  <Pressable
                    disabled={item.section === "pinned" || item.section === "active"}
                    className="flex-1 justify-center self-stretch"
                    onPress={() => {
                      const section = item.section;
                      if (section === "snoozed" || section === "settled")
                        setExpanded((value) => ({ ...value, [section]: !value[section] }));
                    }}
                  >
                    <Text className="text-sm font-t3-semibold text-foreground-muted">
                      {gt`${{ section: m(SECTION_LABELS[item.section]) }} (${{
                        count:
                          item.section === "settled" ? settledCount : sections[item.section].length,
                      }})`}
                    </Text>
                  </Pressable>
                )}
              </ArrangementRow>
            );
          }}
        />
        {visiblePreview ? (
          <Animated.View
            pointerEvents="none"
            className="absolute left-5 right-5 justify-center rounded-xl border border-border bg-screen android:bg-glass-surface px-4"
            style={{ top: 0, height: rowHeight, transform: [{ translateY }] }}
          >
            <Text
              numberOfLines={visiblePreview.destination?.section ? 1 : 2}
              className="text-base font-t3-medium"
            >
              {visiblePreview.thread.title}
            </Text>
            {visiblePreview.destination?.section ? (
              <Text className="text-xs text-foreground-muted">
                {threadDragAction(
                  visiblePreview.sourceSection,
                  visiblePreview.destination.section,
                  m,
                )}
              </Text>
            ) : null}
          </Animated.View>
        ) : null}
      </View>
    </>
  );

  if (Platform.OS === "android") {
    return (
      <OverlayPortal>
        <View
          accessibilityViewIsModal={props.open}
          importantForAccessibility={props.open ? "yes" : "no-hide-descendants"}
          className="flex-1 items-center justify-end"
          style={[StyleSheet.absoluteFill, { zIndex: 70 }]}
          pointerEvents={props.open ? "box-none" : "none"}
        >
          <Reanimated.View
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundColor: isDark ? "rgba(2, 5, 12, 0.48)" : "rgba(6, 12, 24, 0.24)",
              },
              androidScrimStyle,
            ]}
          >
            <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={props.onClose} />
          </Reanimated.View>
          <Reanimated.View
            collapsable={false}
            style={[
              {
                height: sheetHeight,
                width: "100%",
                ...(tabletMaxWidth !== undefined ? { maxWidth: tabletMaxWidth } : undefined),
              },
              androidSheetStyle,
            ]}
          >
            <BottomSheetContext value={false}>
              <RoutedFormSheetContext value={false}>
                <GlassSurface
                  tuningGroup="containers"
                  backdropChannel="content"
                  forceNested={false}
                  allowAsymmetricCorners
                  topLeftRadius={radius}
                  topRightRadius={radius}
                  bottomLeftRadius={0}
                  bottomRightRadius={0}
                  blurRadius={24}
                  refraction={0.24}
                  tintColor={isDark ? "rgba(4, 6, 10, 0.76)" : "rgba(248, 250, 255, 0.80)"}
                  style={{ flex: 1 }}
                >
                  <BottomSheetContext value>
                    <RoutedFormSheetContext value={false}>
                      {scrimColor ? (
                        <View
                          pointerEvents="none"
                          style={[
                            StyleSheet.absoluteFill,
                            {
                              backgroundColor: scrimColor,
                              borderTopLeftRadius: radius,
                              borderTopRightRadius: radius,
                            },
                          ]}
                        />
                      ) : null}
                      <SafeAreaView edges={["bottom", "left", "right"]} style={{ flex: 1 }}>
                        {sheetBody}
                      </SafeAreaView>
                      <View
                        pointerEvents="none"
                        className="absolute top-1.5 h-1 w-8 self-center rounded-full bg-header-foreground/40"
                      />
                    </RoutedFormSheetContext>
                  </BottomSheetContext>
                </GlassSurface>
              </RoutedFormSheetContext>
            </BottomSheetContext>
          </Reanimated.View>
        </View>
      </OverlayPortal>
    );
  }

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={props.onClose}
    >
      <GestureHandlerRootView style={{ flex: 1 }}>
        {/* A Modal is its own native hierarchy, so measure its own safe area, including side
            insets for the camera, instead of the presenting screen's. */}
        <SafeAreaProvider style={{ flex: 1 }}>
          <View className="flex-1 bg-screen">
            <SafeAreaView style={{ flex: 1 }}>{sheetBody}</SafeAreaView>
          </View>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </Modal>
  );
}

export function ThreadArrangementHost() {
  const open = useAtomValue(threadArrangementOpenAtom);
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) {
    setMounted(true);
  }
  if (Platform.OS !== "android") {
    return open ? (
      <ThreadArrangementSheet
        open
        onClose={() => appAtomRegistry.set(threadArrangementOpenAtom, false)}
      />
    ) : null;
  }
  return mounted ? (
    <ThreadArrangementSheet
      open={open}
      onClose={() => appAtomRegistry.set(threadArrangementOpenAtom, false)}
      onExited={() => {
        if (!appAtomRegistry.get(threadArrangementOpenAtom)) {
          setMounted(false);
        }
      }}
    />
  ) : null;
}
