import { expect, it } from "vite-plus/test";

import {
  ANDROID_TABLET_DIALOG_MAX_WIDTH,
  ANDROID_TABLET_SHEET_MAX_WIDTH,
  computeAndroidSheetDragFrame,
  resolveAndroidDialogMaxWidth,
  resolveAndroidSheetDetentHeights,
  resolveAndroidSheetMaxWidth,
  resolveAndroidSheetRelease,
} from "./androidSheetMotion";

it("caps Android sheet and dialog widths on tablets (>= 768dp) while keeping phones full-width/compact", () => {
  expect(resolveAndroidSheetMaxWidth(412)).toBeUndefined();
  expect(resolveAndroidSheetMaxWidth(767)).toBeUndefined();
  expect(resolveAndroidSheetMaxWidth(768)).toBe(ANDROID_TABLET_SHEET_MAX_WIDTH);
  expect(resolveAndroidSheetMaxWidth(1280)).toBe(ANDROID_TABLET_SHEET_MAX_WIDTH);
  expect(ANDROID_TABLET_SHEET_MAX_WIDTH).toBeGreaterThanOrEqual(560);
  expect(ANDROID_TABLET_SHEET_MAX_WIDTH).toBeLessThanOrEqual(640);

  expect(resolveAndroidDialogMaxWidth(412)).toBe(360);
  expect(resolveAndroidDialogMaxWidth(767)).toBe(360);
  expect(resolveAndroidDialogMaxWidth(768)).toBe(ANDROID_TABLET_DIALOG_MAX_WIDTH);
  expect(resolveAndroidDialogMaxWidth(1280)).toBe(ANDROID_TABLET_DIALOG_MAX_WIDTH);
  expect(ANDROID_TABLET_DIALOG_MAX_WIDTH).toBeGreaterThanOrEqual(560);
  expect(ANDROID_TABLET_DIALOG_MAX_WIDTH).toBeLessThanOrEqual(640);
});

it("resolves sorted, clamped, deduplicated detent heights from ratios", () => {
  expect(resolveAndroidSheetDetentHeights([0.92, 0.55], 800)).toEqual([440, 736]);
  expect(resolveAndroidSheetDetentHeights([0.55, 0.555], 800)).toEqual([440]);
  expect(resolveAndroidSheetDetentHeights(undefined, 800)).toEqual([440, 736]);
  expect(resolveAndroidSheetDetentHeights([1], 800)).toEqual([768]);
});

it("anchors bottom edge while dragging between detents and slides down below min detent", () => {
  const expanded = computeAndroidSheetDragFrame({
    deltaY: -180,
    startHeight: 440,
    startTranslateY: 0,
    minHeight: 440,
    maxHeight: 736,
    dismissEnabled: true,
  });
  expect(expanded).toEqual({ height: 620, translateY: 0, scrimOpacity: 1 });

  const overExpanded = computeAndroidSheetDragFrame({
    deltaY: -400,
    startHeight: 440,
    startTranslateY: 0,
    minHeight: 440,
    maxHeight: 736,
    dismissEnabled: true,
  });
  expect(overExpanded.translateY).toBe(0);
  expect(overExpanded.height).toBeGreaterThan(736);
  expect(overExpanded.height).toBeLessThanOrEqual(764);

  const dismissing = computeAndroidSheetDragFrame({
    deltaY: 220,
    startHeight: 440,
    startTranslateY: 0,
    minHeight: 440,
    maxHeight: 736,
    dismissEnabled: true,
  });
  expect(dismissing.height).toBe(440);
  expect(dismissing.translateY).toBe(220);
  expect(dismissing.scrimOpacity).toBeCloseTo(0.5, 4);

  const blocked = computeAndroidSheetDragFrame({
    deltaY: 220,
    startHeight: 440,
    startTranslateY: 0,
    minHeight: 440,
    maxHeight: 736,
    dismissEnabled: false,
  });
  expect(blocked.height).toBe(440);
  expect(blocked.translateY).toBeLessThanOrEqual(32);
  expect(blocked.scrimOpacity).toBe(1);
});

it("snaps between detents and dismisses past threshold or downward flick", () => {
  const expandSnap = resolveAndroidSheetRelease({
    currentHeight: 560,
    currentTranslateY: 0,
    detentHeights: [440, 736],
    velocityY: -900,
    dismissEnabled: true,
  });
  expect(expandSnap).toEqual({
    action: "snap",
    targetHeight: 736,
    heightVelocity: 900,
  });

  const collapseSnap = resolveAndroidSheetRelease({
    currentHeight: 620,
    currentTranslateY: 0,
    detentHeights: [440, 736],
    velocityY: 800,
    dismissEnabled: true,
  });
  expect(collapseSnap).toEqual({
    action: "snap",
    targetHeight: 440,
    heightVelocity: -800,
  });

  const dismissPull = resolveAndroidSheetRelease({
    currentHeight: 440,
    currentTranslateY: 140,
    detentHeights: [440, 736],
    velocityY: 100,
    dismissEnabled: true,
  });
  expect(dismissPull).toEqual({ action: "dismiss", velocityY: 100 });

  const blockedDismiss = resolveAndroidSheetRelease({
    currentHeight: 440,
    currentTranslateY: 140,
    detentHeights: [440, 736],
    velocityY: 1400,
    dismissEnabled: false,
  });
  expect(blockedDismiss.action).toBe("snap");
});
