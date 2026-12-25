import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native-reanimated", () => ({
  ReduceMotion: { System: "system" },
}));

import {
  ANDROID_COMPOSER_INSET_SETTLE_MS,
  COMPOSER_SPRING_CONFIG,
  DICTATION_SPRING_CONFIG,
  GLASS_BUBBLE_SPRING_CONFIG,
  computeAndroidEditorInset,
  computeAndroidFeedFollowTranslateY,
  computeAndroidKeyboardStickyTranslateY,
  computeCompactEditorMetrics,
  computeComposerCornerRadius,
  computeComposerSurfaceHeight,
  computeExpandedEditorFrame,
  computeGlassBubbleFrame,
  computeSwipeRevealWidth,
  computeToolbarReveal,
  deriveComposerShellDraft,
  resolveAndroidComposerInsetReconcileTiming,
  resolveComposerInsetCommitMode,
  resolveModelControlPrompt,
  sameComposerShellDraft,
  shouldCommitComposerContentSize,
  shouldCommitComposerHeightState,
  shouldPulseKeyboardBackdrop,
} from "./composerMotion";

describe("composerMotion", () => {
  it("configures interruptible overshoot-clamped springs respecting system reduce motion", () => {
    for (const config of [
      COMPOSER_SPRING_CONFIG,
      GLASS_BUBBLE_SPRING_CONFIG,
      DICTATION_SPRING_CONFIG,
    ]) {
      expect(config.overshootClamping).toBe(true);
      expect(config.reduceMotion).toBe("system");
      expect(config.stiffness).toBeGreaterThan(200);
      expect(config.damping).toBeGreaterThan(15);
      expect(config.energyThreshold).toBeGreaterThanOrEqual(1e-4);
    }
  });

  it("filters ordinary draft keystrokes out of the read-only model control prompt and canonicalizes ultrathink", () => {
    expect(resolveModelControlPrompt("")).toBe("");
    expect(resolveModelControlPrompt("Checking Android liquid glass composer")).toBe("");
    expect(resolveModelControlPrompt("Please ultrathink about this")).toBe("ultrathink");
    expect(resolveModelControlPrompt("ULTRATHINK mode")).toBe("ultrathink");
  });

  it("computes total composer surface height from one unified sum without negative drift", () => {
    expect(
      computeComposerSurfaceHeight({
        paddingVertical: 2,
        accessoryHeight: 0,
        editorRowHeight: 44,
      }),
    ).toBe(48);

    expect(
      computeComposerSurfaceHeight({
        paddingVertical: 2,
        accessoryHeight: 90,
        editorRowHeight: 108,
      }),
    ).toBe(202);

    expect(
      computeComposerSurfaceHeight({
        paddingVertical: -4,
        accessoryHeight: -10,
        editorRowHeight: 44,
      }),
    ).toBe(44);
  });

  it("morphs corner radius monotonically from capsule pill to rounded rect without bulging", () => {
    // 48dp compact phone pill (half-height 24) with base pill radius 27 -> expanded 22.
    const samples = [0, 0.25, 0.5, 0.75, 1].map((expansion) =>
      computeComposerCornerRadius({
        currentHeight: 48 + (112 - 48) * expansion,
        compactHeight: 48,
        compactRadius: 27,
        expandedRadius: 22,
        expansion,
      }),
    );

    expect(samples[0]).toBe(24);
    expect(samples[samples.length - 1]).toBe(22);
    for (let i = 1; i < samples.length; i += 1) {
      expect(samples[i]!).toBeLessThanOrEqual(samples[i - 1]!);
    }

    // Never exceeds half the current height even on very small frames.
    expect(
      computeComposerCornerRadius({
        currentHeight: 20,
        compactHeight: 48,
        compactRadius: 27,
        expandedRadius: 22,
        expansion: 0.5,
      }),
    ).toBe(10);
  });

  it("resets effective content height when draft is cleared so compact placeholder stays centered", () => {
    const cleared = computeCompactEditorMetrics({
      lineHeight: 22,
      inlineEditorMinHeight: 36,
      inset: 6,
      contentHeight: 88, // stale 4-line height from the message just sent
      contentWidth: 260,
      valueLength: 0,
      compactWidth: 160,
      expandedEditorBottom: 52,
    });

    expect(cleared.isExpanded).toBe(false);
    expect(cleared.editorHeight).toBe(36);
    expect(cleared.compactRowHeight).toBe(44);
    expect(cleared.compactBottom).toBe(4);
    expect(cleared.targetRowHeight).toBe(44);
  });

  it("expands when text overflows compact width or wraps past 1.5 lines", () => {
    const singleLineOverflow = computeCompactEditorMetrics({
      lineHeight: 22,
      inlineEditorMinHeight: 36,
      inset: 6,
      contentHeight: 22,
      contentWidth: 180,
      valueLength: 24,
      compactWidth: 150,
      expandedEditorBottom: 52,
    });
    expect(singleLineOverflow.isExpanded).toBe(true);
    expect(singleLineOverflow.targetRowHeight).toBe(36 + 52);

    const fourLineClamped = computeCompactEditorMetrics({
      lineHeight: 22,
      inlineEditorMinHeight: 36,
      inset: 6,
      contentHeight: 200,
      contentWidth: 120,
      valueLength: 300,
      compactWidth: 150,
      expandedEditorBottom: 52,
    });
    expect(fourLineClamped.isExpanded).toBe(true);
    expect(fourLineClamped.maxEditorHeight).toBe(22 * 4 + 12);
    expect(fourLineClamped.editorHeight).toBe(22 * 4 + 12);
    expect(fourLineClamped.expandedRowHeight).toBe(22 * 4 + 12 + 52);

    const alwaysTwoRowEmpty = computeCompactEditorMetrics({
      lineHeight: 22,
      inlineEditorMinHeight: 36,
      inset: 6,
      contentHeight: 0,
      contentWidth: 0,
      valueLength: 0,
      compactWidth: 150,
      expandedEditorBottom: 48,
      alwaysExpanded: true,
    });
    expect(alwaysTwoRowEmpty.isExpanded).toBe(true);
    expect(alwaysTwoRowEmpty.editorHeight).toBe(36);
    expect(alwaysTwoRowEmpty.targetRowHeight).toBe(36 + 48);
  });

  it("centers compact Android single-line text via top inset and uses base inset when expanded", () => {
    expect(
      computeAndroidEditorInset({
        lineHeight: 22,
        minimumEditorHeight: 36,
        baseInset: 6,
        isExpanded: false,
      }),
    ).toBe(7);
    expect(
      computeAndroidEditorInset({
        lineHeight: 22,
        minimumEditorHeight: 36,
        baseInset: 6,
        isExpanded: true,
      }),
    ).toBe(6);
    expect(
      computeAndroidEditorInset({
        lineHeight: 28,
        minimumEditorHeight: 40,
        baseInset: 6,
        isExpanded: false,
      }),
    ).toBe(6);
  });

  it("ignores single-line width updates that do not cross the compact expand threshold", () => {
    // Still compact: typing characters inside compact slot should not trigger React commits.
    expect(
      shouldCommitComposerContentSize({
        previous: { width: 40, height: 22 },
        next: { width: 52, height: 22 },
        compactWidth: 150,
        lineHeight: 22,
      }),
    ).toBe(false);

    // Crossing compactWidth triggers expansion.
    expect(
      shouldCommitComposerContentSize({
        previous: { width: 144, height: 22 },
        next: { width: 156, height: 22 },
        compactWidth: 150,
        lineHeight: 22,
      }),
    ).toBe(true);

    // Already expanded on line 1: further single-line width growth is ignored.
    expect(
      shouldCommitComposerContentSize({
        previous: { width: 156, height: 22 },
        next: { width: 280, height: 22 },
        compactWidth: 150,
        lineHeight: 22,
      }),
    ).toBe(false);

    // Wrapping to line 2 always commits because height changed.
    expect(
      shouldCommitComposerContentSize({
        previous: { width: 156, height: 22 },
        next: { width: 0, height: 44 },
        compactWidth: 150,
        lineHeight: 22,
      }),
    ).toBe(true);

    // Deleting back below compactWidth on line 1 commits so compact pill can collapse.
    expect(
      shouldCommitComposerContentSize({
        previous: { width: 156, height: 22 },
        next: { width: 120, height: 22 },
        compactWidth: 150,
        lineHeight: 22,
      }),
    ).toBe(true);
  });

  it("keeps editor text riding the growing top edge and snaps far edge to prevent rewrap", () => {
    const start = computeExpandedEditorFrame({
      compactLeft: 48,
      compactRight: 112,
      compactBottom: 4,
      expandedInset: 14,
      expansion: 0,
      isExpanded: true,
      currentRowHeight: 44,
      targetEditorHeight: 60,
      minimumEditorHeight: 36,
      expandedEditorBottom: 52,
    });
    const mid = computeExpandedEditorFrame({
      compactLeft: 48,
      compactRight: 112,
      compactBottom: 4,
      expandedInset: 14,
      expansion: 0.5,
      isExpanded: true,
      currentRowHeight: 78,
      targetEditorHeight: 60,
      minimumEditorHeight: 36,
      expandedEditorBottom: 52,
    });
    const end = computeExpandedEditorFrame({
      compactLeft: 48,
      compactRight: 112,
      compactBottom: 4,
      expandedInset: 14,
      expansion: 1,
      isExpanded: true,
      currentRowHeight: 112,
      targetEditorHeight: 60,
      minimumEditorHeight: 36,
      expandedEditorBottom: 52,
    });

    // Far edge snaps immediately so lines never rewrap mid-motion.
    expect(start.right).toBe(14);
    expect(mid.right).toBe(14);
    expect(end.right).toBe(14);

    // Top rides smoothly from compactBottom -> 0, left glides from 48 -> 14.
    expect(start.top).toBe(4);
    expect(mid.top).toBe(2);
    expect(end.top).toBe(0);
    expect(mid.left).toBe(31);
    expect(end.left).toBe(14);

    // Editor clip stays above the bottom toolbar throughout expansion and settles at target height.
    expect(start.height).toBe(44);
    expect(mid.height).toBe(52);
    expect(end.height).toBe(60);
  });

  it("reveals toolbar controls by moving clip width and falls back to cross-fade under reduce motion", () => {
    expect(computeToolbarReveal({ progress: 0, naturalWidth: 140, reducedMotion: false })).toEqual({
      width: 0,
      opacity: 0,
    });
    const mid = computeToolbarReveal({ progress: 0.56, naturalWidth: 140, reducedMotion: false });
    expect(mid.width).toBeCloseTo(70, 5);
    expect(mid.opacity).toBe(1);

    const reduced = computeToolbarReveal({
      progress: 0.5,
      naturalWidth: 140,
      reducedMotion: true,
    });
    expect(reduced).toEqual({ width: 140, opacity: 0.5 });
  });

  it("grows glass bubbles from their edge with matching per-frame corner radius", () => {
    const closed = computeGlassBubbleFrame({
      progress: 0,
      targetWidth: 44,
      targetHeight: 44,
      reducedMotion: false,
    });
    expect(closed).toEqual({ width: 0, height: 0, borderRadius: 0, opacity: 0 });

    const half = computeGlassBubbleFrame({
      progress: 0.5,
      targetWidth: 44,
      targetHeight: 44,
      reducedMotion: false,
    });
    expect(half.width).toBe(22);
    expect(half.height).toBe(22);
    expect(half.borderRadius).toBe(11);
    expect(half.opacity).toBe(1);

    const horizontal = computeGlassBubbleFrame({
      progress: 0.5,
      targetWidth: 156,
      targetHeight: 56,
      reducedMotion: false,
      mode: "horizontal-edge",
    });
    expect(horizontal.width).toBe(78);
    expect(horizontal.height).toBe(56);
    expect(horizontal.borderRadius).toBe(28);

    const reduced = computeGlassBubbleFrame({
      progress: 0.4,
      targetWidth: 44,
      targetHeight: 44,
      reducedMotion: true,
    });
    expect(reduced).toEqual({ width: 44, height: 44, borderRadius: 22, opacity: 0.4 });
  });

  it("computes smooth swipe reveal width and edge-only keyboard backdrop pulses", () => {
    expect(computeSwipeRevealWidth({ progress: -0.2, actionWidth: 76 })).toBe(0);
    expect(computeSwipeRevealWidth({ progress: 0.5, actionWidth: 76 })).toBe(38);
    expect(computeSwipeRevealWidth({ progress: 1.4, actionWidth: 76 })).toBe(76);

    expect(shouldPulseKeyboardBackdrop(0, 0.05)).toBe(true);
    expect(shouldPulseKeyboardBackdrop(1, 0.92)).toBe(true);
    expect(shouldPulseKeyboardBackdrop(0.2, 0.4)).toBe(false);
    expect(shouldPulseKeyboardBackdrop(0.95, 1)).toBe(false);
    expect(shouldPulseKeyboardBackdrop(0, 0)).toBe(false);
  });

  it("keeps Android keyboard sticky translation strictly monotonic with constant gap", () => {
    const openedOffset = 24;
    // While the keyboard traverses the 24dp bottom inset, composer stays planted at 0.
    expect(
      computeAndroidKeyboardStickyTranslateY({
        keyboardTranslation: 0,
        openedOffset,
        enabled: true,
      }),
    ).toBe(0);
    expect(
      computeAndroidKeyboardStickyTranslateY({
        keyboardTranslation: -12,
        openedOffset,
        enabled: true,
      }),
    ).toBe(0);
    expect(
      computeAndroidKeyboardStickyTranslateY({
        keyboardTranslation: -24,
        openedOffset,
        enabled: true,
      }),
    ).toBe(0);

    // Once past the bottom inset, translation moves monotonically 1:1 with keyboard top.
    const samples = [0, -10, -24, -40, -120, -240, -318].map((keyboardTranslation) =>
      computeAndroidKeyboardStickyTranslateY({
        keyboardTranslation,
        openedOffset,
        enabled: true,
      }),
    );
    for (let i = 1; i < samples.length; i += 1) {
      expect(samples[i]!).toBeLessThanOrEqual(samples[i - 1]!);
    }
    expect(samples[samples.length - 1]).toBe(-294);

    // Gap above keyboard stays identical across every engaged frame: (translateY - keyboardTranslation) == openedOffset.
    for (const keyboardTranslation of [-24, -80, -180, -318]) {
      const y = computeAndroidKeyboardStickyTranslateY({
        keyboardTranslation,
        openedOffset,
        enabled: true,
      });
      expect(y - keyboardTranslation).toBe(openedOffset);
    }

    // Disabled or non-finite values stay safely at 0.
    expect(
      computeAndroidKeyboardStickyTranslateY({
        keyboardTranslation: -318,
        openedOffset,
        enabled: false,
      }),
    ).toBe(0);
    expect(
      computeAndroidKeyboardStickyTranslateY({
        keyboardTranslation: Number.NaN,
        openedOffset,
        enabled: true,
      }),
    ).toBe(0);
  });

  it("defers mid-spring Android composer inset updates until settle while keeping iOS and first layout immediate", () => {
    expect(ANDROID_COMPOSER_INSET_SETTLE_MS).toBeGreaterThanOrEqual(200);
    // First layout always commits immediately on Android so initial feed bottom padding is exact.
    expect(
      resolveComposerInsetCommitMode({
        isAndroid: true,
        hasMeasuredOnce: false,
        previousHeight: 60,
        nextHeight: 60,
      }),
    ).toBe("immediate");
    // Sub-pixel jitter after first layout is ignored.
    expect(
      resolveComposerInsetCommitMode({
        isAndroid: true,
        hasMeasuredOnce: true,
        previousHeight: 60,
        nextHeight: 60.3,
      }),
    ).toBe("ignore");
    // Android spring height changes settle before re-laying out the feed ScrollView.
    expect(
      resolveComposerInsetCommitMode({
        isAndroid: true,
        hasMeasuredOnce: true,
        previousHeight: 60,
        nextHeight: 112,
      }),
    ).toBe("settle");
    // iOS behavior stays immediate on every change >= 0.5pt.
    expect(
      resolveComposerInsetCommitMode({
        isAndroid: false,
        hasMeasuredOnce: true,
        previousHeight: 60,
        nextHeight: 112,
      }),
    ).toBe("immediate");
  });

  it("keeps composer shell draft summary stable across plain-text keystrokes while surfacing commands, triggers, and ultrathink", () => {
    const empty = deriveComposerShellDraft("");
    const spaces = deriveComposerShellDraft("   ");
    const first = deriveComposerShellDraft("Checking Android liquid glass");
    const second = deriveComposerShellDraft("Checking Android liquid glass composer expansion");

    expect(empty.hasText).toBe(false);
    expect(empty.hasNonWhitespaceText).toBe(false);
    expect(spaces.hasText).toBe(true);
    expect(spaces.hasNonWhitespaceText).toBe(false);
    expect(sameComposerShellDraft(empty, spaces)).toBe(false);

    // Ordinary typing produces structurally equal summaries so the outer composer shell skips re-renders.
    expect(sameComposerShellDraft(first, second)).toBe(true);
    expect(first.localCommandText).toBe("");
    expect(first.ultrathinkPrompt).toBe("");
    expect(first.hasPotentialCommandTrigger).toBe(false);

    // Slash commands, mentions, PR refs, currency/skill prefixes, and ultrathink surface immediately
    // while keeping subsequent argument/body keystrokes structurally equal.
    const slash = deriveComposerShellDraft("  /side check this");
    const slashMore = deriveComposerShellDraft("  /side check this much longer follow-up");
    expect(slash.localCommandText).toBe("/side x");
    expect(slash.hasPotentialCommandTrigger).toBe(true);
    expect(sameComposerShellDraft(second, slash)).toBe(false);
    expect(sameComposerShellDraft(slash, slashMore)).toBe(true);

    const clearOnly = deriveComposerShellDraft("/clear");
    const clearWithArgs = deriveComposerShellDraft("/clear more");
    expect(clearOnly.localCommandText).toBe("/clear");
    expect(clearWithArgs.localCommandText).toBe("/clear x");
    expect(sameComposerShellDraft(clearOnly, clearWithArgs)).toBe(false);

    expect(deriveComposerShellDraft("see @src/app.ts").hasPotentialCommandTrigger).toBe(true);
    expect(deriveComposerShellDraft("fix #42").hasPotentialCommandTrigger).toBe(true);
    expect(deriveComposerShellDraft("run $review").hasPotentialCommandTrigger).toBe(true);
    expect(deriveComposerShellDraft("use €skill").hasPotentialCommandTrigger).toBe(true);

    const ultra = deriveComposerShellDraft("please ultrathink this");
    const ultraMore = deriveComposerShellDraft("please ultrathink this longer prompt");
    expect(ultra.ultrathinkPrompt).toBe("ultrathink");
    expect(sameComposerShellDraft(second, ultra)).toBe(false);
    expect(sameComposerShellDraft(ultra, ultraMore)).toBe(true);
  });

  it("skips post-initial React composerHeight commits on Android when no React-only consumer is active", () => {
    expect(
      shouldCommitComposerHeightState({
        isAndroid: true,
        hasCommittedOnce: false,
        needsReactHeightState: false,
      }),
    ).toBe(true);
    expect(
      shouldCommitComposerHeightState({
        isAndroid: true,
        hasCommittedOnce: true,
        needsReactHeightState: false,
      }),
    ).toBe(false);
    expect(
      shouldCommitComposerHeightState({
        isAndroid: true,
        hasCommittedOnce: true,
        needsReactHeightState: true,
      }),
    ).toBe(true);
    expect(
      shouldCommitComposerHeightState({
        isAndroid: false,
        hasCommittedOnce: true,
        needsReactHeightState: false,
      }),
    ).toBe(true);
  });

  it("tracks Android composer height springs continuously and matches reconcile timing to ScrollView layout vs rAF", () => {
    // Expanding composer (48 -> 132) lifts feed content continuously (-84dp).
    expect(
      computeAndroidFeedFollowTranslateY({
        isAndroid: true,
        enabled: true,
        liveSurfaceHeight: 132,
        committedSurfaceHeight: 48,
      }),
    ).toBe(-84);

    // Collapsing composer (132 -> 48) lowers feed content continuously (+84dp) with no delayed snap.
    expect(
      computeAndroidFeedFollowTranslateY({
        isAndroid: true,
        enabled: true,
        liveSurfaceHeight: 48,
        committedSurfaceHeight: 132,
      }),
    ).toBe(84);

    // Sub-quarter-pixel jitter clamps cleanly to 0; disabled/non-Android/uninitialized stay 0.
    expect(
      computeAndroidFeedFollowTranslateY({
        isAndroid: true,
        enabled: true,
        liveSurfaceHeight: 48.1,
        committedSurfaceHeight: 48,
      }),
    ).toBe(0);
    expect(
      computeAndroidFeedFollowTranslateY({
        isAndroid: true,
        enabled: false,
        liveSurfaceHeight: 48,
        committedSurfaceHeight: 132,
      }),
    ).toBe(0);
    expect(
      computeAndroidFeedFollowTranslateY({
        isAndroid: false,
        enabled: true,
        liveSurfaceHeight: 48,
        committedSurfaceHeight: 132,
      }),
    ).toBe(0);
    expect(
      computeAndroidFeedFollowTranslateY({
        isAndroid: true,
        enabled: true,
        liveSurfaceHeight: 48,
        committedSurfaceHeight: 0,
      }),
    ).toBe(0);

    // Collapse clamps scrollY during the same layout pass; expand waits for KeyboardChatScrollView's rAF.
    expect(resolveAndroidComposerInsetReconcileTiming({ previousInset: 164, nextInset: 80 })).toBe(
      "same-frame",
    );
    expect(resolveAndroidComposerInsetReconcileTiming({ previousInset: 80, nextInset: 164 })).toBe(
      "next-frame",
    );
  });
});
