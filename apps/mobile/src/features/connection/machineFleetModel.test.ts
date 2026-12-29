import {
  BearerConnectionProfile,
  BearerConnectionTarget,
  type ConnectionRoute,
} from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import {
  buildRouteOrderForPreference,
  buildRouteOrderPromotingId,
  isDeviceHardwareIconId,
  isEnvironmentsViewMode,
  resolveDeviceHardwareIcon,
  sanitizeEnvironmentDeviceIcons,
  summarizeEnvironmentRoutes,
} from "./machineFleetModel";

function makeServerConfig(
  os: ServerConfig["environment"]["platform"]["os"],
  machine?: ServerConfig["environment"]["platform"]["machine"],
  environmentIcon?: ServerConfig["settings"]["environmentIcon"],
): Pick<ServerConfig, "environment" | "settings"> {
  return {
    environment: {
      platform: {
        os,
        arch: "arm64",
        ...(machine ? { machine } : {}),
      },
    } as ServerConfig["environment"],
    settings: (environmentIcon ? { environmentIcon } : {}) as ServerConfig["settings"],
  };
}

function makeRoute(connectionId: string, url: string): ConnectionRoute {
  return {
    target: new BearerConnectionTarget({
      environmentId: EnvironmentId.make("env-1"),
      connectionId,
      label: connectionId,
    }),
    profile: Option.some(
      new BearerConnectionProfile({
        connectionId,
        environmentId: EnvironmentId.make("env-1"),
        label: connectionId,
        httpBaseUrl: url,
        wsBaseUrl: url.replace(/^http/, "ws"),
      }),
    ),
  };
}

describe("machineFleetModel", () => {
  it("validates view modes and sanitizes device hardware icon overrides", () => {
    expect(isEnvironmentsViewMode("grid")).toBe(true);
    expect(isEnvironmentsViewMode("list")).toBe(true);
    expect(isEnvironmentsViewMode("cards")).toBe(false);

    expect(isDeviceHardwareIconId("macStudio")).toBe(true);
    expect(isDeviceHardwareIconId("proArtP16")).toBe(true);
    expect(isDeviceHardwareIconId("galaxyS25Ultra")).toBe(true);
    expect(isDeviceHardwareIconId("galaxyTabS11Ultra")).toBe(true);
    expect(isDeviceHardwareIconId("invalid")).toBe(false);

    expect(
      sanitizeEnvironmentDeviceIcons({
        env1: "macStudio",
        env2: "auto",
        env3: "not-real",
        "": "macbook",
      }),
    ).toEqual({ env1: "macStudio" });

    expect(sanitizeEnvironmentDeviceIcons(null)).toBeUndefined();
    expect(sanitizeEnvironmentDeviceIcons(["macbook"])).toBeUndefined();
    expect(sanitizeEnvironmentDeviceIcons("macbook")).toBeUndefined();
    expect(sanitizeEnvironmentDeviceIcons({ env1: "auto", env2: "invalid" })).toEqual({});
    expect(sanitizeEnvironmentDeviceIcons({ ["a".repeat(129)]: "macbook" })).toEqual({});

    const manyIcons = Object.fromEntries(
      Array.from({ length: 70 }, (_, index) => [`env-${index}`, "macMini"]),
    );
    expect(Object.keys(sanitizeEnvironmentDeviceIcons(manyIcons) ?? {})).toHaveLength(64);
  });

  it("auto-detects hardware portraits from platform, machine kind, label hints, and user overrides", () => {
    expect(
      resolveDeviceHardwareIcon({
        override: "imac",
        serverConfig: makeServerConfig("darwin", "laptop"),
        environmentLabel: "My MacBook Pro",
      }),
    ).toBe("imac");

    expect(
      resolveDeviceHardwareIcon({
        isLocalMobileHost: true,
        mobileHostDeviceKind: "phone",
        mobilePlatformOs: "android",
      }),
    ).toBe("androidPhone");

    expect(
      resolveDeviceHardwareIcon({
        isLocalMobileHost: true,
        mobileHostDeviceKind: "phone",
        mobilePlatformOs: "ios",
      }),
    ).toBe("iphone");

    expect(
      resolveDeviceHardwareIcon({
        isLocalMobileHost: true,
        mobileHostDeviceKind: "tablet",
        mobilePlatformOs: "ios",
      }),
    ).toBe("tablet");

    expect(
      resolveDeviceHardwareIcon({
        serverConfig: makeServerConfig("darwin", "mac-studio"),
        environmentLabel: "Studio",
      }),
    ).toBe("macStudio");

    expect(
      resolveDeviceHardwareIcon({
        serverConfig: makeServerConfig("darwin", "laptop"),
        environmentLabel: "Workstation",
      }),
    ).toBe("macbook");

    expect(
      resolveDeviceHardwareIcon({
        serverConfig: makeServerConfig("windows", "laptop"),
        environmentLabel: "ROG Zephyrus G14",
      }),
    ).toBe("windowsLaptop");

    expect(
      resolveDeviceHardwareIcon({
        serverConfig: makeServerConfig("windows", "desktop"),
        environmentLabel: "Desktop PC",
      }),
    ).toBe("windowsDesktop");

    expect(
      resolveDeviceHardwareIcon({
        serverConfig: makeServerConfig("linux", "server"),
        environmentLabel: "prod-box",
      }),
    ).toBe("linuxServer");

    expect(
      resolveDeviceHardwareIcon({
        serverConfig: null,
        environmentLabel: "Mac mini M4",
      }),
    ).toBe("macMini");

    expect(
      resolveDeviceHardwareIcon({
        serverConfig: makeServerConfig("windows", "desktop"),
        environmentLabel: "ASUS ProArt P16",
      }),
    ).toBe("proArtP16");

    expect(
      resolveDeviceHardwareIcon({
        serverConfig: makeServerConfig("windows", "desktop"),
        environmentLabel: "Studio-P16",
      }),
    ).toBe("proArtP16");

    expect(
      resolveDeviceHardwareIcon({
        serverConfig: makeServerConfig("windows", "desktop"),
        environmentLabel: "Creator H7606",
      }),
    ).toBe("proArtP16");

    expect(
      resolveDeviceHardwareIcon({
        serverConfig: makeServerConfig("windows", "desktop"),
        environmentLabel: "ThinkPad X1",
      }),
    ).toBe("windowsLaptop");

    expect(
      resolveDeviceHardwareIcon({
        serverConfig: makeServerConfig("darwin", "desktop"),
        environmentLabel: "Dev-MBP",
      }),
    ).toBe("macbook");

    expect(
      resolveDeviceHardwareIcon({
        isLocalMobileHost: true,
        mobileHostDeviceKind: "phone",
        mobilePlatformOs: "android",
        deviceModelName: "SM-S938Q",
        deviceManufacturer: "samsung",
      }),
    ).toBe("galaxyS25Ultra");

    expect(
      resolveDeviceHardwareIcon({
        isLocalMobileHost: true,
        mobileHostDeviceKind: "phone",
        mobilePlatformOs: "android",
        environmentLabel: "S25U",
      }),
    ).toBe("galaxyS25Ultra");

    expect(
      resolveDeviceHardwareIcon({
        isLocalMobileHost: true,
        mobileHostDeviceKind: "tablet",
        mobilePlatformOs: "android",
        deviceModelName: "SM-X930",
        deviceManufacturer: "samsung",
      }),
    ).toBe("galaxyTabS11Ultra");

    expect(
      resolveDeviceHardwareIcon({
        isLocalMobileHost: true,
        mobileHostDeviceKind: "tablet",
        mobilePlatformOs: "android",
        environmentLabel: "Galaxy Tab S11 Ultra",
      }),
    ).toBe("galaxyTabS11Ultra");

    expect(
      resolveDeviceHardwareIcon({
        serverConfig: makeServerConfig("android", "tablet"),
        environmentLabel: "SM-X936B",
      }),
    ).toBe("galaxyTabS11Ultra");

    expect(
      resolveDeviceHardwareIcon({
        serverConfig: makeServerConfig("android", "phone"),
        environmentLabel: "Galaxy S25 Ultra",
      }),
    ).toBe("galaxyS25Ultra");
  });

  it("summarizes route priorities and reorders Tailscale vs Local cleanly", () => {
    const tailscale = makeRoute("route-tailscale", "https://mac.tail1234.ts.net:3773");
    const lan = makeRoute("route-lan", "http://192.168.1.42:3773");
    const routes = [tailscale, lan];

    const summary = summarizeEnvironmentRoutes(routes, null);
    expect(summary.primaryKind).toBe("tailnet");
    expect(summary.automaticPreference).toBe("tailscale");
    expect(summary.hasTailscaleRoute).toBe(true);
    expect(summary.hasLocalRoute).toBe(true);
    expect(summary.routeCount).toBe(2);

    const localFirst = buildRouteOrderForPreference(routes, "local");
    expect(localFirst).toEqual(["route-lan", "route-tailscale"]);

    const promoted = buildRouteOrderPromotingId(routes, "route-lan");
    expect(promoted).toEqual(["route-lan", "route-tailscale"]);

    const tailscaleFirst = buildRouteOrderForPreference([lan, tailscale], "tailscale");
    expect(tailscaleFirst).toEqual(["route-tailscale", "route-lan"]);

    expect(summarizeEnvironmentRoutes([], null)).toEqual({
      primaryRouteId: null,
      primaryKind: null,
      activeRouteId: null,
      activeKind: null,
      automaticPreference: "other",
      hasTailscaleRoute: false,
      hasLocalRoute: false,
      primaryAddress: null,
      routeCount: 0,
    });
    expect(buildRouteOrderPromotingId([], "route-lan")).toEqual([]);
    expect(buildRouteOrderPromotingId([tailscale], "route-tailscale")).toEqual(["route-tailscale"]);
    expect(buildRouteOrderPromotingId(routes, "missing-route")).toEqual([
      "route-tailscale",
      "route-lan",
    ]);
    expect(buildRouteOrderForPreference([], "local")).toEqual([]);

    const publicRoute = makeRoute("route-public", "https://remote.example.com/env-1");
    expect(summarizeEnvironmentRoutes([publicRoute], null)).toMatchObject({
      primaryKind: "public",
      automaticPreference: "other",
      hasTailscaleRoute: false,
      hasLocalRoute: false,
      routeCount: 1,
    });
    expect(buildRouteOrderForPreference([publicRoute, lan], "tailscale")).toEqual([
      "route-lan",
      "route-public",
    ]);
    expect(buildRouteOrderForPreference([publicRoute, tailscale], "local")).toEqual([
      "route-tailscale",
      "route-public",
    ]);
    expect(summarizeEnvironmentRoutes(routes, "route-lan")).toMatchObject({
      primaryRouteId: "route-tailscale",
      primaryKind: "tailnet",
      activeRouteId: "route-lan",
      activeKind: "lan",
      automaticPreference: "tailscale",
      primaryAddress: "http://192.168.1.42:3773",
    });
  });
});
