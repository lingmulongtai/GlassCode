import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  ENVIRONMENT_MACHINE_KINDS,
  EnvironmentMachineKind,
  ExecutionEnvironmentDescriptor,
  ExecutionEnvironmentPlatformOs,
  isEnvironmentMachineKind,
} from "./environment.ts";

const decodeDescriptor = Schema.decodeUnknownSync(ExecutionEnvironmentDescriptor);

const descriptor = {
  environmentId: "environment-1",
  label: "Local",
  platform: { os: "darwin", arch: "arm64" },
  serverVersion: "0.0.32",
  capabilities: { repositoryIdentity: true },
} as const;

describe("ExecutionEnvironmentDescriptor", () => {
  it("decodes old, recognized and future manual installation descriptors", () => {
    expect(decodeDescriptor(descriptor).capabilities.serverInstallation).toBeUndefined();
    for (const installation of [
      { kind: "npx" },
      { kind: "npm-global", prefix: "/opt/node" },
      { kind: "t3-launcher", launcher: "/opt/bin/t3", baseDir: "/data/t3" },
    ]) {
      expect(
        decodeDescriptor({
          ...descriptor,
          capabilities: { ...descriptor.capabilities, serverInstallation: installation },
        }).capabilities.serverInstallation,
      ).toEqual(installation);
    }
    const spaced = { kind: "t3-launcher", launcher: "/opt/bin/t3 ", baseDir: " /data/t3 " };
    expect(
      decodeDescriptor({
        ...descriptor,
        capabilities: { ...descriptor.capabilities, serverInstallation: spaced },
      }).capabilities.serverInstallation,
    ).toEqual(spaced);
    for (const installation of [
      { kind: "future-manager" },
      { kind: "npm-global" },
      { kind: "t3-launcher", launcher: "t3" },
    ]) {
      expect(
        decodeDescriptor({
          ...descriptor,
          capabilities: { ...descriptor.capabilities, serverInstallation: installation },
        }).capabilities.serverInstallation,
      ).toBeUndefined();
    }
  });

  it("decodes android/ios platform OSes, phone/tablet machine kinds, and mobile host capabilities", () => {
    const decodeOs = Schema.decodeUnknownSync(ExecutionEnvironmentPlatformOs);
    const decodeMachine = Schema.decodeUnknownSync(EnvironmentMachineKind);

    expect(decodeOs("android")).toBe("android");
    expect(decodeOs("ios")).toBe("ios");
    expect(decodeMachine("phone")).toBe("phone");
    expect(decodeMachine("tablet")).toBe("tablet");
    expect(isEnvironmentMachineKind("phone")).toBe(true);
    expect(isEnvironmentMachineKind("tablet")).toBe(true);
    expect(ENVIRONMENT_MACHINE_KINDS).toContain("phone");
    expect(ENVIRONMENT_MACHINE_KINDS).toContain("tablet");

    const androidPhone = decodeDescriptor({
      ...descriptor,
      platform: { os: "android", arch: "arm64", machine: "phone" },
      capabilities: {
        repositoryIdentity: true,
        mobileHost: true,
        mobilePhoneAutomation: true,
      },
    });
    expect(androidPhone.platform).toEqual({ os: "android", arch: "arm64", machine: "phone" });
    expect(androidPhone.capabilities.mobileHost).toBe(true);
    expect(androidPhone.capabilities.mobilePhoneAutomation).toBe(true);

    const iosTablet = decodeDescriptor({
      ...descriptor,
      platform: { os: "ios", arch: "arm64", machine: "tablet" },
      capabilities: { repositoryIdentity: true, mobileHost: true },
    });
    expect(iosTablet.platform).toEqual({ os: "ios", arch: "arm64", machine: "tablet" });
    expect(iosTablet.capabilities.mobileHost).toBe(true);
    expect(iosTablet.capabilities.mobilePhoneAutomation).toBeUndefined();

    const base = decodeDescriptor(descriptor);
    expect(base.capabilities.mobileHost).toBeUndefined();
    expect(base.capabilities.mobilePhoneAutomation).toBeUndefined();
  });
});
