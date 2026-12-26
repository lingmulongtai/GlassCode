import type { DevicePlatform } from "@t3tools/contracts/device";

import { DEFAULT_DEVICE_ASPECT, type FloatRect } from "./deviceFloatLayout";

export type DeviceFrameKind =
  | "iphone-island"
  | "iphone-notch"
  | "iphone-classic"
  | "ipad"
  | "android-phone"
  | "android-tablet";

export type DeviceFrameFinish = "black-titanium" | "natural-titanium" | "silver";

export const DEFAULT_DEVICE_FRAME_FINISH: DeviceFrameFinish = "black-titanium";

export function isDeviceFrameFinish(value: unknown): value is DeviceFrameFinish {
  return value === "black-titanium" || value === "natural-titanium" || value === "silver";
}

export interface DeviceFrameButtonSpec {
  readonly id: string;
  readonly edge: "left" | "right" | "top" | "bottom";
  /** Position along the edge as a fraction of the edge length (0..1). */
  readonly offsetRatio: number;
  /** Length along the edge as a fraction of the edge length. */
  readonly lengthRatio: number;
}

export interface DeviceFrameCutoutSpec {
  readonly kind: "dynamic-island" | "notch" | "punch-hole" | "bezel-dot" | "none";
  readonly rect: FloatRect;
  readonly borderRadius: number;
  readonly lensCenter?: { readonly x: number; readonly y: number; readonly radius: number };
}

export interface FramedDeviceLayout {
  readonly kind: DeviceFrameKind;
  readonly landscape: boolean;
  /** Frame exterior bounds inside the host container (excluding protruding hardware buttons). */
  readonly outerRect: FloatRect;
  /** Exact inner display viewport rect (1:1 aspect ratio with the streamed device screen). */
  readonly screenRect: FloatRect;
  readonly bezelWidth: number;
  readonly topBezelWidth: number;
  readonly bottomBezelWidth: number;
  readonly metallicRimWidth: number;
  readonly buttonProtrusion: number;
  readonly screenCornerRadius: number;
  readonly outerCornerRadius: number;
  readonly cutout: DeviceFrameCutoutSpec;
  readonly buttons: ReadonlyArray<DeviceFrameButtonSpec>;
}

const IPHONE_CLASSIC_PATTERN = /\biphone\s*(se|8|7|6s?|5s?)\b/i;
const IPHONE_NOTCH_PATTERN = /\biphone\s*(x|xs|xr|11|12|13|14(?!\s*pro))\b/i;
const IPAD_PATTERN = /\bipad\b/i;
const ANDROID_TABLET_PATTERN = /\b(tablet|pad|tab\b|fold\b.*unfolded|pixel\s*tablet)/i;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function resolveDeviceFrameKind(input: {
  readonly platform: DevicePlatform;
  readonly deviceName?: string | null;
  readonly aspect: number;
}): DeviceFrameKind {
  const name = input.deviceName ?? "";
  const safeAspect =
    Number.isFinite(input.aspect) && input.aspect > 0 ? input.aspect : DEFAULT_DEVICE_ASPECT;
  const shortOverLong = safeAspect < 1 ? safeAspect : 1 / safeAspect;

  if (input.platform === "ios") {
    if (IPAD_PATTERN.test(name) || shortOverLong >= 0.65) {
      return "ipad";
    }
    if (IPHONE_CLASSIC_PATTERN.test(name)) {
      return "iphone-classic";
    }
    if (IPHONE_NOTCH_PATTERN.test(name)) {
      return "iphone-notch";
    }
    return "iphone-island";
  }

  if (ANDROID_TABLET_PATTERN.test(name) || shortOverLong >= 0.66) {
    return "android-tablet";
  }
  return "android-phone";
}

function buildButtons(
  kind: DeviceFrameKind,
  landscape: boolean,
): ReadonlyArray<DeviceFrameButtonSpec> {
  if (kind === "ipad" || kind === "android-tablet") {
    return landscape
      ? [
          { id: "power", edge: "left", offsetRatio: 0.14, lengthRatio: 0.08 },
          { id: "vol-up", edge: "top", offsetRatio: 0.12, lengthRatio: 0.065 },
          { id: "vol-down", edge: "top", offsetRatio: 0.2, lengthRatio: 0.065 },
        ]
      : [
          { id: "power", edge: "top", offsetRatio: 0.82, lengthRatio: 0.09 },
          { id: "vol-up", edge: "right", offsetRatio: 0.11, lengthRatio: 0.065 },
          { id: "vol-down", edge: "right", offsetRatio: 0.19, lengthRatio: 0.065 },
        ];
  }

  if (kind === "android-phone") {
    return landscape
      ? [
          { id: "vol-rocker", edge: "top", offsetRatio: 0.24, lengthRatio: 0.145 },
          { id: "power", edge: "top", offsetRatio: 0.44, lengthRatio: 0.08 },
        ]
      : [
          { id: "vol-rocker", edge: "right", offsetRatio: 0.23, lengthRatio: 0.145 },
          { id: "power", edge: "right", offsetRatio: 0.43, lengthRatio: 0.08 },
        ];
  }

  // iPhone hardware button layout (Action/Mute + Vol Up + Vol Down on left, Power on right).
  return landscape
    ? [
        { id: "action", edge: "bottom", offsetRatio: 0.16, lengthRatio: 0.042 },
        { id: "vol-up", edge: "bottom", offsetRatio: 0.24, lengthRatio: 0.082 },
        { id: "vol-down", edge: "bottom", offsetRatio: 0.34, lengthRatio: 0.082 },
        { id: "power", edge: "top", offsetRatio: 0.27, lengthRatio: 0.125 },
      ]
    : [
        { id: "action", edge: "left", offsetRatio: 0.16, lengthRatio: 0.042 },
        { id: "vol-up", edge: "left", offsetRatio: 0.24, lengthRatio: 0.082 },
        { id: "vol-down", edge: "left", offsetRatio: 0.34, lengthRatio: 0.082 },
        { id: "power", edge: "right", offsetRatio: 0.27, lengthRatio: 0.125 },
      ];
}

function buildCutout(input: {
  readonly kind: DeviceFrameKind;
  readonly landscape: boolean;
  readonly screenWidth: number;
  readonly screenHeight: number;
  readonly bezelWidth: number;
}): DeviceFrameCutoutSpec {
  const { kind, landscape, screenWidth, screenHeight, bezelWidth } = input;
  const shortSide = Math.min(screenWidth, screenHeight);

  if (kind === "iphone-island") {
    const islandLong = clamp(shortSide * 0.295, 58, 126);
    const islandShort = clamp(shortSide * 0.082, 16, 36);
    const edgeInset = clamp(shortSide * 0.028, 6, 13);
    if (landscape) {
      const rect: FloatRect = {
        x: edgeInset,
        y: (screenHeight - islandLong) / 2,
        width: islandShort,
        height: islandLong,
      };
      return {
        kind: "dynamic-island",
        rect,
        borderRadius: islandShort / 2,
        lensCenter: {
          x: rect.x + rect.width / 2,
          y: rect.y + rect.height * 0.28,
          radius: clamp(islandShort * 0.19, 2.2, 4.8),
        },
      };
    }
    const rect: FloatRect = {
      x: (screenWidth - islandLong) / 2,
      y: edgeInset,
      width: islandLong,
      height: islandShort,
    };
    return {
      kind: "dynamic-island",
      rect,
      borderRadius: islandShort / 2,
      lensCenter: {
        x: rect.x + rect.width * 0.72,
        y: rect.y + rect.height / 2,
        radius: clamp(islandShort * 0.19, 2.2, 4.8),
      },
    };
  }

  if (kind === "iphone-notch") {
    const notchLong = clamp(shortSide * 0.42, 74, 164);
    const notchDepth = clamp(shortSide * 0.072, 14, 30);
    if (landscape) {
      return {
        kind: "notch",
        rect: {
          x: 0,
          y: (screenHeight - notchLong) / 2,
          width: notchDepth,
          height: notchLong,
        },
        borderRadius: clamp(notchDepth * 0.48, 7, 14),
      };
    }
    return {
      kind: "notch",
      rect: {
        x: (screenWidth - notchLong) / 2,
        y: 0,
        width: notchLong,
        height: notchDepth,
      },
      borderRadius: clamp(notchDepth * 0.48, 7, 14),
    };
  }

  if (kind === "android-phone") {
    const diameter = clamp(shortSide * 0.042, 7, 15);
    const edgeInset = clamp(shortSide * 0.024, 5, 11);
    const rect: FloatRect = landscape
      ? {
          x: edgeInset,
          y: (screenHeight - diameter) / 2,
          width: diameter,
          height: diameter,
        }
      : {
          x: (screenWidth - diameter) / 2,
          y: edgeInset,
          width: diameter,
          height: diameter,
        };
    return {
      kind: "punch-hole",
      rect,
      borderRadius: diameter / 2,
      lensCenter: {
        x: rect.x + diameter / 2,
        y: rect.y + diameter / 2,
        radius: diameter * 0.28,
      },
    };
  }

  if (kind === "ipad" || kind === "android-tablet" || kind === "iphone-classic") {
    const diameter = clamp(bezelWidth * 0.42, 4, 8);
    return {
      kind: "bezel-dot",
      rect: {
        x: (screenWidth - diameter) / 2,
        y: -bezelWidth / 2 - diameter / 2,
        width: diameter,
        height: diameter,
      },
      borderRadius: diameter / 2,
    };
  }

  return {
    kind: "none",
    rect: { x: 0, y: 0, width: 0, height: 0 },
    borderRadius: 0,
  };
}

/**
 * Computes the exact Framable-style hardware chassis and inner OLED screen rectangle inside
 * `containerWidth x containerHeight` so the streamed screen keeps its exact aspect ratio with
 * zero clipping of the titanium rim or protruding hardware side buttons.
 */
export function computeFramedDeviceLayout(input: {
  readonly containerWidth: number;
  readonly containerHeight: number;
  readonly aspect: number;
  readonly platform: DevicePlatform;
  readonly deviceName?: string | null;
}): FramedDeviceLayout {
  const containerW = Math.max(1, input.containerWidth);
  const containerH = Math.max(1, input.containerHeight);
  const safeAspect =
    Number.isFinite(input.aspect) && input.aspect > 0 ? input.aspect : DEFAULT_DEVICE_ASPECT;
  const landscape = safeAspect >= 1;
  const kind = resolveDeviceFrameKind({
    platform: input.platform,
    deviceName: input.deviceName,
    aspect: safeAspect,
  });

  // Estimate bezel & button margins from the maximum contain-fitted screen so one deterministic pass
  // produces exact aspect-preserved inner screen bounds with comfortable breathing room.
  const rawShort = Math.min(containerW, containerH);
  const isClassic = kind === "iphone-classic";
  const isTablet = kind === "ipad" || kind === "android-tablet";
  const isAndroidPhone = kind === "android-phone";

  const bezelWidth = clamp(rawShort * (isTablet ? 0.032 : isAndroidPhone ? 0.032 : 0.036), 6, 13);
  const topBezelWidth = isClassic && !landscape ? clamp(rawShort * 0.11, 24, 48) : bezelWidth;
  const bottomBezelWidth = isClassic && !landscape ? clamp(rawShort * 0.11, 24, 48) : bezelWidth;
  const buttonProtrusion = clamp(rawShort * 0.011, 2.5, 4);
  const metallicRimWidth = clamp(bezelWidth * 0.27, 2, 3.6);
  // Landscape phones/tablets and portrait tablets place hardware buttons on top/bottom edges.
  const hasVerticalButtons = landscape || isTablet;
  const verticalButtonPad = hasVerticalButtons ? buttonProtrusion : 0;
  const padX = bezelWidth + buttonProtrusion + 3;

  const availW = Math.max(24, containerW - padX * 2);
  const availH = Math.max(
    24,
    containerH - (topBezelWidth + bottomBezelWidth + verticalButtonPad * 2 + 6),
  );

  let screenW: number;
  let screenH: number;
  if (availW / availH > safeAspect) {
    screenH = availH;
    screenW = screenH * safeAspect;
  } else {
    screenW = availW;
    screenH = screenW / safeAspect;
  }

  const outerW = screenW + bezelWidth * 2;
  const outerH = screenH + topBezelWidth + bottomBezelWidth;
  const outerX = (containerW - outerW) / 2;
  const outerY = Math.max(verticalButtonPad + 3, (containerH - outerH) / 2);

  const screenRect: FloatRect = {
    x: outerX + bezelWidth,
    y: outerY + topBezelWidth,
    width: screenW,
    height: screenH,
  };
  const outerRect: FloatRect = {
    x: outerX,
    y: outerY,
    width: outerW,
    height: outerH,
  };

  const screenShort = Math.min(screenW, screenH);
  const screenCornerRadius = isClassic
    ? 4
    : isTablet
      ? clamp(screenShort * 0.045, 8, 20)
      : isAndroidPhone
        ? clamp(screenShort * 0.095, 16, 36)
        : clamp(screenShort * 0.132, 22, 48);
  const outerCornerRadius = isClassic
    ? clamp(screenShort * 0.12, 24, 42)
    : screenCornerRadius + bezelWidth;

  return {
    kind,
    landscape,
    outerRect,
    screenRect,
    bezelWidth,
    topBezelWidth,
    bottomBezelWidth,
    metallicRimWidth,
    buttonProtrusion,
    screenCornerRadius,
    outerCornerRadius,
    cutout: buildCutout({
      kind,
      landscape,
      screenWidth: screenW,
      screenHeight: screenH,
      bezelWidth,
    }),
    buttons: buildButtons(kind, landscape),
  };
}
