import { describe, expect, it } from "vite-plus/test";

import { machineKindFromWindowsProbe } from "./ServerEnvironmentMachine.ts";

describe("machineKindFromWindowsProbe", () => {
  it("classifies Windows laptops from SMBIOS chassis types", () => {
    expect(machineKindFromWindowsProbe("10\n2\nASUSTeK COMPUTER INC.\nProArt P16 H7606")).toBe(
      "laptop",
    );
    expect(machineKindFromWindowsProbe("9\n2\nLENOVO\nThinkPad X1 Carbon")).toBe("laptop");
    expect(machineKindFromWindowsProbe("31\n8\nMicrosoft Corporation\nSurface Pro")).toBe("laptop");
  });

  it("falls back to PCSystemType when chassis type is empty or unknown", () => {
    expect(machineKindFromWindowsProbe("\n2\nASUSTeK\nCreator Laptop")).toBe("laptop");
    expect(machineKindFromWindowsProbe("2\n1\nCustom\nWorkstation")).toBe("desktop");
    expect(machineKindFromWindowsProbe("\n4\nDell Inc.\nPowerEdge")).toBe("server");
  });

  it("detects virtual machines as cloud", () => {
    expect(machineKindFromWindowsProbe("3\n1\nMicrosoft Corporation\nVirtual Machine")).toBe(
      "cloud",
    );
    expect(machineKindFromWindowsProbe("10\n2\nQEMU\nStandard PC")).toBe("cloud");
  });
});
