import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeVM from "node:vm";
import { getReactI18nCache, msg } from "gt-react-native";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { m, setActiveLocale } from "../../i18n/messages";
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
    setActiveLocale("en");
    vi.restoreAllMocks();
  });

  it("translates both plain and variable-bearing client-runtime msg() texts in Japanese", () => {
    const enCatalog = JSON.parse(
      NodeFS.readFileSync(NodePath.resolve(__dirname, "../../i18n/translations/en.json"), "utf8"),
    ) as Record<string, unknown>;
    const jaCatalog = JSON.parse(
      NodeFS.readFileSync(NodePath.resolve(__dirname, "../../i18n/translations/ja.json"), "utf8"),
    ) as Record<string, unknown>;
    const jaByEnglish = new Map<string, string>();
    for (const [hash, english] of Object.entries(enCatalog)) {
      const japanese = jaCatalog[hash];
      if (typeof english === "string" && typeof japanese === "string") {
        jaByEnglish.set(english, japanese);
      }
    }
    vi.spyOn(getReactI18nCache(), "lookupTranslation").mockImplementation((locale, source) => {
      if (locale !== "ja" || typeof source !== "string") return undefined;
      return jaByEnglish.get(source) as typeof source | undefined;
    });
    setActiveLocale("ja");

    expect(
      streamDetailText(msg("No video received from the device. Reconnect to try again."), m),
    ).toBe("デバイスから映像を受信していません。再接続してもう一度お試しください。");

    expect(streamDetailText(msg("Video decoder: {message}", { message: "bad frame" }), m)).toBe(
      "ビデオデコーダー: bad frame",
    );

    // Non-catalog raw strings with braces fall back cleanly without throwing
    expect(streamDetailText("raw error {unclosed", m)).toBe("raw error {unclosed");
  });
});
