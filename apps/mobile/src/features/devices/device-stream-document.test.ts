import * as NodeVM from "node:vm";
import { getMessages, initializeGT, msg, type M } from "gt-react-native/testing";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { deviceStreamDocument, deviceStreamMessage } from "./device-stream-document";

vi.mock("@t3tools/mobile-device-stream", () => ({ default: "" }));
vi.mock("react-native", () => ({ Platform: { OS: "android" }, View: () => null }));
vi.mock("react-native-webview", () => ({ WebView: () => null }));
vi.mock("../../components/ui/Button", () => ({ Button: () => null }));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: () => null }));

import { streamDetailText } from "./DeviceStreamWebView";

describe("native device stream document", () => {
  it("keeps ticket and device values from terminating the embedded script", () => {
    const deviceId = '</script><script>alert("device")</script>';
    const configuration = JSON.stringify({ deviceId, ticket: "<ticket>" });
    const html = deviceStreamDocument(
      configuration,
      "var T3DeviceStream={start(input){return input}};",
    );
    const script = html.match(/<script>([\s\S]*)<\/script>/)?.[1];
    expect(html.match(/<script>/g)).toHaveLength(1);
    const input: unknown = NodeVM.runInNewContext(script!, { window: { addEventListener() {} } });
    expect(input).toEqual({ deviceId, ticket: "<ticket>" });
  });
  it("reports a bootstrap exception to the native recovery UI", () => {
    const postMessage = vi.fn();
    const html = deviceStreamDocument(
      "{}",
      'var T3DeviceStream={start(){throw new Error("startup")}};',
    );
    NodeVM.runInNewContext(html.match(/<script>([\s\S]*)<\/script>/)![1]!, {
      window: { addEventListener() {}, ReactNativeWebView: { postMessage } },
    });
    expect(JSON.parse(postMessage.mock.calls[0]![0] as string)).toEqual({
      type: "status",
      status: "error",
      detail: "Device viewer stopped unexpectedly.",
    });
  });
});

describe("native device stream messages", () => {
  it("parses valid screen size messages", () => {
    expect(deviceStreamMessage('{"type":"screen","width":1080,"height":2400}')).toEqual({
      type: "screen",
      width: 1080,
      height: 2400,
    });
    expect(deviceStreamMessage('{"type":"screen","width":2400,"height":1080}')).toEqual({
      type: "screen",
      width: 2400,
      height: 1080,
    });
  });

  it.each([
    "invalid JSON",
    "null",
    '"input"',
    "{}",
    '{"type":"input","connected":"yes"}',
    '{"type":"unknown"}',
    '{"type":"status","status":"unknown"}',
    '{"type":"status","status":"error","detail":42}',
    '{"type":"status"}',
    '{"type":"screen"}',
    '{"type":"screen","width":0,"height":100}',
    '{"type":"screen","width":-100,"height":200}',
    '{"type":"screen","width":100,"height":0}',
    '{"type":"screen","width":"100","height":200}',
    '{"type":"screen","width":null,"height":200}',
  ])("ignores invalid bridge messages: %s", (data) => expect(deviceStreamMessage(data)).toBeNull());
});

describe("streamDetailText localization", () => {
  afterEach(() => {
    initializeGT({ defaultLocale: "en" });
    vi.restoreAllMocks();
  });

  it("translates both plain and variable-bearing client-runtime msg() texts in Japanese", async () => {
    initializeGT({
      defaultLocale: "en",
      locales: ["en", "ja"],
      locale: "ja",
      translations: {
        ja: {
          "6c373bba6ca49e44":
            "デバイスから映像を受信していません。再接続してもう一度お試しください。",
          "76db937530aeb1a3": ["ビデオデコーダー: ", ["message"]],
          "e76a38e390ab5ba8": "終了",
        },
      },
    });
    const m = await getMessages();
    const keepMarked: M = ((message) => message) as M;

    expect(
      streamDetailText(msg("No video received from the device. Reconnect to try again."), m),
    ).toBe("デバイスから映像を受信していません。再接続してもう一度お試しください。");

    expect(streamDetailText(msg`Video decoder: ${{ message: "bad frame" }}`, m)).toBe(
      "ビデオデコーダー: bad frame",
    );

    expect(
      streamDetailText(
        msg`Video decoder: ${{ message: keepMarked(msg({ context: "device lease end reason" })`ended`) }}`,
        m,
      ),
    ).toBe("ビデオデコーダー: 終了");

    // Non-catalog raw strings with braces fall back cleanly without throwing
    expect(streamDetailText("raw error {unclosed", m)).toBe("raw error {unclosed");
  });
});
