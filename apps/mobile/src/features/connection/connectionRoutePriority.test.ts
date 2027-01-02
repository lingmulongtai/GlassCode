import { describe, expect, it } from "vite-plus/test";
import {
  classifyConnectionRouteTier,
  rankConnectionRouteIdsForLanPriority,
} from "./connectionRoutePriority";

describe("connectionRoutePriority", () => {
  it("classifies .local mDNS, RFC1918 LAN, Tailscale, and Relay routes accurately", () => {
    expect(classifyConnectionRouteTier({ address: "http://ombp.local:3773" })).toBe("lan-mdns");
    expect(classifyConnectionRouteTier({ address: "http://192.168.1.42:3773" })).toBe("lan-mdns");
    expect(classifyConnectionRouteTier({ address: "https://oap16.tail4204cd.ts.net" })).toBe(
      "tailscale",
    );
    expect(classifyConnectionRouteTier({ address: "http://100.88.12.5:3773" })).toBe("tailscale");
    expect(classifyConnectionRouteTier({ address: "https://abc.relay.t3.codes" })).toBe("relay");
  });

  it("ranks routes strictly LAN (.local) > Tailscale > Direct > Relay", () => {
    const result = rankConnectionRouteIdsForLanPriority([
      { id: "r-relay", kind: "relay", address: "https://host.t3.codes" },
      { id: "r-ts", kind: "tailnet", address: "https://oap16.tail4204cd.ts.net" },
      { id: "r-mdns", kind: "lan", address: "http://oap16.local:3773" },
      { id: "r-pub", kind: "public", address: "https://dev.example.com" },
    ]);

    expect(result.orderedIds).toEqual(["r-mdns", "r-ts", "r-pub", "r-relay"]);
    expect(result.changed).toBe(true);
    expect(result.preferredLanRouteId).toBe("r-mdns");
  });
});
