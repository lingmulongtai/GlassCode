import { describe, expect, it } from "vite-plus/test";

import {
  computeFramedDeviceLayout,
  isDeviceFrameFinish,
  resolveDeviceFrameKind,
} from "./deviceFrameGeometry";

describe("deviceFrameGeometry", () => {
  it("resolves hardware silhouettes from platform, name, and aspect", () => {
    expect(
      resolveDeviceFrameKind({ platform: "ios", deviceName: "iPhone 18 Pro", aspect: 1206 / 2622 }),
    ).toBe("iphone-island");
    expect(
      resolveDeviceFrameKind({ platform: "ios", deviceName: "iPhone 13", aspect: 1170 / 2532 }),
    ).toBe("iphone-notch");
    expect(
      resolveDeviceFrameKind({
        platform: "ios",
        deviceName: "iPhone SE (3rd generation)",
        aspect: 750 / 1334,
      }),
    ).toBe("iphone-classic");
    expect(
      resolveDeviceFrameKind({
        platform: "ios",
        deviceName: "iPad Pro 13-inch",
        aspect: 1032 / 1376,
      }),
    ).toBe("ipad");
    expect(
      resolveDeviceFrameKind({
        platform: "android",
        deviceName: "Pixel 9 Pro",
        aspect: 1080 / 2424,
      }),
    ).toBe("android-phone");
    expect(
      resolveDeviceFrameKind({
        platform: "android",
        deviceName: "Pixel Tablet",
        aspect: 1600 / 2560,
      }),
    ).toBe("android-tablet");
  });

  it("fits the full chassis and buttons inside container bounds while preserving exact stream aspect", () => {
    const aspect = 1206 / 2622;
    const layout = computeFramedDeviceLayout({
      containerWidth: 386,
      containerHeight: 680,
      aspect,
      platform: "ios",
      deviceName: "iPhone 18 Pro",
    });

    expect(layout.kind).toBe("iphone-island");
    expect(layout.landscape).toBe(false);
    expect(layout.screenRect.width / layout.screenRect.height).toBeCloseTo(aspect, 4);
    expect(layout.outerRect.x - layout.buttonProtrusion).toBeGreaterThanOrEqual(0);
    expect(
      layout.outerRect.x + layout.outerRect.width + layout.buttonProtrusion,
    ).toBeLessThanOrEqual(386);
    expect(layout.outerRect.y).toBeGreaterThanOrEqual(0);
    expect(layout.outerRect.y + layout.outerRect.height).toBeLessThanOrEqual(680);
    expect(layout.outerCornerRadius).toBeCloseTo(layout.screenCornerRadius + layout.bezelWidth, 4);
    expect(layout.cutout.kind).toBe("dynamic-island");
    expect(layout.buttons.some((button) => button.id === "power" && button.edge === "right")).toBe(
      true,
    );
  });

  it("rotates cutout and buttons cleanly for landscape streams", () => {
    const layout = computeFramedDeviceLayout({
      containerWidth: 386,
      containerHeight: 680,
      aspect: 2622 / 1206,
      platform: "ios",
      deviceName: "iPhone 18 Pro",
    });

    expect(layout.landscape).toBe(true);
    expect(layout.screenRect.width).toBeGreaterThan(layout.screenRect.height);
    expect(layout.cutout.rect.height).toBeGreaterThan(layout.cutout.rect.width);
    expect(layout.buttons.some((button) => button.id === "power" && button.edge === "top")).toBe(
      true,
    );
  });

  it("renders a punch-hole cutout and right-side rocker for Android phones", () => {
    const layout = computeFramedDeviceLayout({
      containerWidth: 386,
      containerHeight: 680,
      aspect: 1080 / 2400,
      platform: "android",
      deviceName: "Pixel 9",
    });

    expect(layout.kind).toBe("android-phone");
    expect(layout.cutout.kind).toBe("punch-hole");
    expect(layout.buttons.map((button) => button.id)).toEqual(["vol-rocker", "power"]);
  });

  it("reserves top button protrusion space for portrait tablets so hardware buttons never clip", () => {
    for (const sample of [
      { platform: "ios" as const, deviceName: "iPad Pro 13-inch", aspect: 1032 / 1376 },
      { platform: "android" as const, deviceName: "Pixel Tablet", aspect: 1600 / 2560 },
    ]) {
      const layout = computeFramedDeviceLayout({
        containerWidth: 600,
        containerHeight: 720,
        aspect: sample.aspect,
        platform: sample.platform,
        deviceName: sample.deviceName,
      });
      expect(layout.buttons.some((button) => button.edge === "top")).toBe(true);
      expect(layout.outerRect.y - layout.buttonProtrusion).toBeGreaterThanOrEqual(0);
      expect(
        layout.outerRect.x + layout.outerRect.width + layout.buttonProtrusion,
      ).toBeLessThanOrEqual(600);
    }
  });

  it("validates frame finish identifiers", () => {
    expect(isDeviceFrameFinish("black-titanium")).toBe(true);
    expect(isDeviceFrameFinish("natural-titanium")).toBe(true);
    expect(isDeviceFrameFinish("silver")).toBe(true);
    expect(isDeviceFrameFinish("gold")).toBe(false);
    expect(isDeviceFrameFinish(null)).toBe(false);
  });
});
