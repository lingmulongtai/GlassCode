import type { DeviceHubAccess } from "@t3tools/client-runtime/device/hub-access";
import type {
  DesktopCaptureSourceKind,
  DesktopStreamModifiers,
  DesktopStreamMouseButton,
} from "@t3tools/contracts";
import desktopStreamScript from "@t3tools/mobile-desktop-stream";
import { msg, useGT } from "gt-react-native";
import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import { Platform, View } from "react-native";
import { WebView } from "react-native-webview";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { m } from "../../i18n/messages";
import {
  desktopStreamBaseUrl,
  desktopStreamDocument,
  desktopStreamMessage,
  type DesktopPointerMode,
  type DesktopStreamBrowserCommand,
  type DesktopStreamBudget,
  type DesktopStreamConfiguration,
} from "./desktop-stream-document";

export type DesktopStreamStatus = "connecting" | "streaming" | "error";

export interface DesktopStreamStateSnapshot {
  readonly status: DesktopStreamStatus;
  readonly hasShownFrame: boolean;
  readonly error: string | null;
}

export interface DesktopStreamRef {
  readonly configure: (budget: DesktopStreamBudget) => void;
  readonly setInteractive: (interactive: boolean) => void;
  readonly setMode: (input: {
    readonly pointerMode: DesktopPointerMode;
    readonly buttonOverride: DesktopStreamMouseButton | null;
    readonly modifiers: DesktopStreamModifiers;
  }) => void;
  readonly sendKey: (key: string, modifiers?: DesktopStreamModifiers) => void;
  readonly sendText: (text: string) => void;
  readonly focusSource: () => void;
  readonly focusKeyboard: () => void;
  readonly blurKeyboard: () => void;
  readonly resetZoom: () => void;
  readonly pingCursor: () => void;
  readonly retry: () => void;
}

export interface DesktopStreamWebViewProps {
  readonly ref?: Ref<DesktopStreamRef>;
  readonly access: DeviceHubAccess;
  readonly kind: DesktopCaptureSourceKind;
  readonly sourceId: string;
  readonly sourceTitle: string;
  readonly budget: DesktopStreamBudget;
  readonly interactive: boolean;
  readonly pointerMode: DesktopPointerMode;
  readonly buttonOverride: DesktopStreamMouseButton | null;
  readonly modifiers: DesktopStreamModifiers;
  readonly hideOverlay?: boolean;
  readonly background?: string;
  readonly onUnauthorized: () => void;
  readonly onScreen?: (screen: { readonly width: number; readonly height: number }) => void;
  readonly onCanOperateChange?: (canOperate: boolean) => void;
  readonly onKeyboardFocusChange?: (focused: boolean) => void;
  readonly onZoomChange?: (scale: number) => void;
  readonly onStreamStateChange?: (state: DesktopStreamStateSnapshot) => void;
}

const MAX_UNAUTHORIZED_RETRIES = 3;

export function DesktopStreamWebView({ ref, ...props }: DesktopStreamWebViewProps) {
  const gt = useGT();
  const [attempt, setAttempt] = useState(0);
  const processRetried = useRef(false);
  const unauthorizedCount = useRef(0);
  const accessKey = JSON.stringify(props.access);
  const background = props.background ?? "#000000";

  return (
    <DesktopStreamDocumentView
      key={`${attempt}:${accessKey}:${props.kind}:${props.sourceId}`}
      ref={ref}
      access={props.access}
      kind={props.kind}
      sourceId={props.sourceId}
      sourceTitle={props.sourceTitle}
      budget={props.budget}
      interactive={props.interactive}
      pointerMode={props.pointerMode}
      buttonOverride={props.buttonOverride}
      modifiers={props.modifiers}
      hideOverlay={props.hideOverlay}
      background={background}
      baseUrl={desktopStreamBaseUrl(Platform.OS, props.access.httpBase)}
      labels={{
        screen: gt("{source} screen", { source: props.sourceTitle }),
        keyboardInput: gt("PC keyboard input"),
      }}
      onUnauthorized={() => {
        const count = ++unauthorizedCount.current;
        if (count >= MAX_UNAUTHORIZED_RETRIES) return false;
        props.onUnauthorized();
        return true;
      }}
      onScreen={props.onScreen}
      onCanOperateChange={props.onCanOperateChange}
      onKeyboardFocusChange={props.onKeyboardFocusChange}
      onZoomChange={props.onZoomChange}
      onStreamStateChange={props.onStreamStateChange}
      onRetry={() => {
        processRetried.current = false;
        unauthorizedCount.current = 0;
        setAttempt((current) => current + 1);
        props.onUnauthorized();
      }}
      onStreaming={() => {
        processRetried.current = false;
        unauthorizedCount.current = 0;
      }}
      onRecoverProcess={() => {
        if (processRetried.current) return false;
        processRetried.current = true;
        setAttempt((current) => current + 1);
        props.onUnauthorized();
        return true;
      }}
    />
  );
}

function DesktopStreamDocumentView({
  ref,
  access,
  kind,
  sourceId,
  budget,
  interactive,
  pointerMode,
  buttonOverride,
  modifiers,
  hideOverlay = false,
  background,
  baseUrl,
  labels,
  onUnauthorized,
  onScreen,
  onCanOperateChange,
  onKeyboardFocusChange,
  onZoomChange,
  onStreamStateChange,
  onRetry,
  onStreaming,
  onRecoverProcess,
}: {
  readonly ref?: Ref<DesktopStreamRef>;
  readonly access: DeviceHubAccess;
  readonly kind: DesktopCaptureSourceKind;
  readonly sourceId: string;
  readonly sourceTitle: string;
  readonly budget: DesktopStreamBudget;
  readonly interactive: boolean;
  readonly pointerMode: DesktopPointerMode;
  readonly buttonOverride: DesktopStreamMouseButton | null;
  readonly modifiers: DesktopStreamModifiers;
  readonly hideOverlay?: boolean;
  readonly background: string;
  readonly baseUrl: string;
  readonly labels: DesktopStreamConfiguration["labels"];
  readonly onUnauthorized: () => boolean;
  readonly onScreen?: (screen: { readonly width: number; readonly height: number }) => void;
  readonly onCanOperateChange?: (canOperate: boolean) => void;
  readonly onKeyboardFocusChange?: (focused: boolean) => void;
  readonly onZoomChange?: (scale: number) => void;
  readonly onStreamStateChange?: (state: DesktopStreamStateSnapshot) => void;
  readonly onRetry: () => void;
  readonly onStreaming: () => void;
  readonly onRecoverProcess: () => boolean;
}) {
  const webView = useRef<WebView<object>>(null);
  const gt = useGT();
  const active = useRef(false);
  const failed = useRef(false);
  const bootstrapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [status, setStatus] = useState<DesktopStreamStatus>("connecting");
  const [hasShownFrame, setHasShownFrame] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Freeze initial WebView HTML so dynamic mode/budget updates never reload the WebView.
  const [initialConfiguration] = useState(() =>
    JSON.stringify({
      access,
      kind,
      sourceId,
      fps: budget.fps,
      maxDim: budget.maxDim,
      quality: budget.quality,
      interactive,
      pointerMode,
      background,
      labels,
    } satisfies DesktopStreamConfiguration),
  );
  const [stoppedDetail] = useState(() => gt("PC screen viewer stopped unexpectedly."));
  const source = useMemo(
    () => ({
      html: desktopStreamDocument(initialConfiguration, desktopStreamScript, stoppedDetail),
      baseUrl,
    }),
    [baseUrl, initialConfiguration, stoppedDetail],
  );

  const sendCommand = (cmd: DesktopStreamBrowserCommand) => {
    webView.current?.injectJavaScript(
      `window.T3DesktopStream?.command(${JSON.stringify(cmd)}); true;`,
    );
  };
  const pushCommand = useEffectEvent((cmd: DesktopStreamBrowserCommand) => {
    if (!active.current || failed.current) return;
    sendCommand(cmd);
  });

  const notifyStateChange = useEffectEvent((snapshot: DesktopStreamStateSnapshot) => {
    onStreamStateChange?.(snapshot);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors stream status to an external unscaled PiP overlay
  useEffect(() => {
    notifyStateChange({ status, hasShownFrame, error });
  }, [status, hasShownFrame, error]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes PiP/Fullscreen resolution and fps budget changes to the live WebView stream
  useEffect(() => {
    if (status === "error") return;
    pushCommand({
      type: "configure",
      fps: budget.fps,
      maxDim: budget.maxDim,
      quality: budget.quality,
    });
  }, [budget.fps, budget.maxDim, budget.quality, status]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- toggles WebView touch/cursor interactivity without reloading the stream
  useEffect(() => {
    if (status === "error") return;
    pushCommand({ type: "setInteractive", interactive });
  }, [interactive, status]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs pointer mode, sticky mouse override, and latched modifiers to the WebView
  useEffect(() => {
    if (status === "error") return;
    pushCommand({
      type: "setMode",
      pointerMode,
      buttonOverride,
      modifiers,
    });
  }, [buttonOverride, modifiers, pointerMode, status]);

  const clearBootstrapTimer = () => {
    if (bootstrapTimer.current === null) return;
    clearTimeout(bootstrapTimer.current);
    bootstrapTimer.current = null;
  };

  const fail = (message: string) => {
    if (!active.current || failed.current) return;
    failed.current = true;
    clearBootstrapTimer();
    webView.current?.injectJavaScript("window.T3DesktopStream?.stop(); true;");
    setError(message);
    setStatus("error");
  };

  const bootstrapTimedOut = useEffectEvent(() =>
    fail(m(msg("PC screen viewer could not start. Reconnect to try again."))),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts bootstrap timeout and stops the WebView desktop stream on unmount
  useLayoutEffect(() => {
    active.current = true;
    const view = webView.current;
    bootstrapTimer.current = setTimeout(bootstrapTimedOut, 15_000);
    return () => {
      if (bootstrapTimer.current !== null) clearTimeout(bootstrapTimer.current);
      bootstrapTimer.current = null;
      active.current = false;
      view?.injectJavaScript("window.T3DesktopStream?.stop(); true;");
    };
  }, []);

  useImperativeHandle(ref, () => ({
    configure: (nextBudget) =>
      sendCommand({
        type: "configure",
        fps: nextBudget.fps,
        maxDim: nextBudget.maxDim,
        quality: nextBudget.quality,
      }),
    setInteractive: (nextInteractive) =>
      sendCommand({ type: "setInteractive", interactive: nextInteractive }),
    setMode: (modeInput) =>
      sendCommand({
        type: "setMode",
        pointerMode: modeInput.pointerMode,
        buttonOverride: modeInput.buttonOverride,
        modifiers: modeInput.modifiers,
      }),
    sendKey: (key, keyModifiers) =>
      sendCommand({
        type: "sendKey",
        key,
        action: "press",
        ...(keyModifiers === undefined ? {} : { modifiers: keyModifiers }),
      }),
    sendText: (text) => sendCommand({ type: "sendText", text }),
    focusSource: () => sendCommand({ type: "focusSource" }),
    focusKeyboard: () => sendCommand({ type: "focusKeyboard" }),
    blurKeyboard: () => sendCommand({ type: "blurKeyboard" }),
    resetZoom: () => sendCommand({ type: "resetZoom" }),
    pingCursor: () => sendCommand({ type: "pingCursor" }),
    retry: onRetry,
  }));

  const processTerminated = () => {
    if (!active.current || failed.current) return;
    if (!onRecoverProcess()) fail(m(msg("PC screen viewer stopped. Reconnect to try again.")));
  };

  const showFullCover =
    !hideOverlay && (status === "error" || (!hasShownFrame && status === "connecting"));
  const showReconnectBadge = !hideOverlay && hasShownFrame && status === "connecting";

  return (
    <View className="flex-1" style={{ backgroundColor: background }}>
      <View pointerEvents={interactive ? "auto" : "none"} className="flex-1">
        <WebView<object>
          ref={webView}
          source={source}
          originWhitelist={["*"]}
          scrollEnabled={false}
          bounces={false}
          mixedContentMode="always"
          allowUniversalAccessFromFileURLs
          contentInsetAdjustmentBehavior="never"
          setSupportMultipleWindows={false}
          style={{ flex: 1, backgroundColor: background }}
          onError={() => fail(m(msg("PC screen viewer could not load. Reconnect to try again.")))}
          onHttpError={() =>
            fail(m(msg("PC screen viewer could not load. Reconnect to try again.")))
          }
          onContentProcessDidTerminate={processTerminated}
          onRenderProcessGone={processTerminated}
          onShouldStartLoadWithRequest={(request) =>
            request.url === "about:blank" || request.url === source.baseUrl
          }
          onMessage={(event) => {
            if (!active.current || failed.current) return;
            const message = desktopStreamMessage(event.nativeEvent.data);
            if (message === null) return;
            switch (message.type) {
              case "unauthorized":
                if (!onUnauthorized()) {
                  fail(m(msg("This session can't open the PC screen stream.")));
                }
                return;
              case "screen":
                onScreen?.({ width: message.width, height: message.height });
                return;
              case "meta":
                onCanOperateChange?.(message.canOperate);
                if (message.width > 0 && message.height > 0) {
                  onScreen?.({ width: message.width, height: message.height });
                }
                return;
              case "keyboard":
                onKeyboardFocusChange?.(message.focused);
                return;
              case "zoom":
                onZoomChange?.(message.scale);
                return;
              case "status":
                clearBootstrapTimer();
                if (message.status === "error") {
                  fail(message.detail ?? m(msg("PC screen stream failed.")));
                } else {
                  setStatus(message.status);
                  if (message.status === "streaming") {
                    setHasShownFrame(true);
                    onStreaming();
                  }
                }
            }
          }}
        />
      </View>
      {showFullCover ? (
        <View
          className="absolute inset-0 items-center justify-center gap-4 px-6"
          style={{ backgroundColor: background }}
        >
          {status === "connecting" ? <AppActivityIndicator colorClassName="accent-icon" /> : null}
          <AppText
            accessibilityLiveRegion="polite"
            className="text-center text-sm text-foreground-muted"
          >
            {status === "error" ? error : gt("Connecting to PC screen…")}
          </AppText>
          {status === "error" ? (
            <View className="items-center">
              <Button label={gt("Reconnect")} tone="secondary" onPress={onRetry} />
            </View>
          ) : null}
        </View>
      ) : showReconnectBadge ? (
        <View
          pointerEvents="none"
          className="absolute right-3 top-3 size-8 items-center justify-center rounded-full"
          style={{ backgroundColor: "rgba(0, 0, 0, 0.55)" }}
        >
          <AppActivityIndicator size="small" color="#ffffff" />
        </View>
      ) : null}
    </View>
  );
}
