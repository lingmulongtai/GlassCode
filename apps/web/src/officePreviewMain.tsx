import { officePreviewRequest, type OfficePreviewRequest } from "@t3tools/shared/filePreview";
import { T } from "gt-react";
import { Component, type ErrorInfo, type ReactNode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "./index.css";
import OfficeViewer from "./components/files/OfficeViewer";
import { SharedTooltipProvider } from "./components/ui/shared-tooltip";
import { I18nProvider } from "./i18n/I18nProvider";
import { startI18n, whenLocaleReady } from "./i18n/runtime";
import { refreshTheme, syncBrowserChromeTheme } from "./hooks/useTheme";
import { applyThemePalette } from "./themePalette";

type HostMessage =
  | { readonly type: "office-ready" }
  | { readonly type: "office-error"; readonly message?: string };

interface ReactNativeWebViewBridge {
  postMessage(message: string): void;
}

function postHostMessage(payload: HostMessage) {
  const bridge = (window as Window & { ReactNativeWebView?: ReactNativeWebViewBridge })
    .ReactNativeWebView;
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- ReactNativeWebView.postMessage only accepts a single serialized string.
  bridge?.postMessage(JSON.stringify(payload));
}

class OfficePreviewErrorBoundary extends Component<
  { readonly children: ReactNode; readonly onError: () => void },
  { readonly hasError: boolean }
> {
  override state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo) {
    this.props.onError();
  }

  override render() {
    if (this.state.hasError) {
      return (
        <p className="p-4 text-sm">
          <T>The file is unavailable.</T>
        </p>
      );
    }
    return this.props.children;
  }
}

function OfficePreviewApp(props: {
  readonly request: OfficePreviewRequest | null;
  readonly rootElement: HTMLElement;
}) {
  const { request, rootElement } = props;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reports hosted OfficeViewer readiness and DOM/runtime errors back to the native WebView host
  useEffect(() => {
    if (!request) {
      postHostMessage({ type: "office-error" });
      return;
    }

    let reportedError = false;
    const reportError = (message?: string) => {
      if (reportedError) return;
      reportedError = true;
      postHostMessage({ type: "office-error", ...(message ? { message } : {}) });
    };

    const inspectAlerts = () => {
      const alertNode = rootElement.querySelector('[role="alert"]');
      if (alertNode) {
        reportError(alertNode.textContent?.trim() || undefined);
      }
    };

    const observer = new MutationObserver(inspectAlerts);
    observer.observe(rootElement, { childList: true, subtree: true });

    const onWindowError = (event: ErrorEvent) => reportError(event.message || undefined);
    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      reportError(reason instanceof Error ? reason.message : undefined);
    };
    window.addEventListener("error", onWindowError);
    window.addEventListener("unhandledrejection", onUnhandledRejection);

    postHostMessage({ type: "office-ready" });
    inspectAlerts();

    return () => {
      observer.disconnect();
      window.removeEventListener("error", onWindowError);
      window.removeEventListener("unhandledrejection", onUnhandledRejection);
    };
  }, [request, rootElement]);

  return (
    <I18nProvider>
      <SharedTooltipProvider>
        <OfficePreviewErrorBoundary onError={() => postHostMessage({ type: "office-error" })}>
          {request ? (
            <OfficeViewer
              src={request.src}
              name={request.name}
              kind={request.kind}
              allowLargeFile
              onLoadAnyway={() => {}}
            />
          ) : (
            <p className="p-4 text-sm">
              <T>The file is unavailable.</T>
            </p>
          )}
        </OfficePreviewErrorBoundary>
      </SharedTooltipProvider>
    </I18nProvider>
  );
}

const request = officePreviewRequest(new URL(location.href));
const root = document.getElementById("t3-office-preview");
if (root) {
  if (request?.theme) {
    applyThemePalette(request.theme, request.theme);
    document.documentElement.classList.toggle("dark", request.theme === "dark");
    syncBrowserChromeTheme();
  } else {
    refreshTheme();
  }
  startI18n();
  void whenLocaleReady().then(() =>
    createRoot(root).render(<OfficePreviewApp request={request} rootElement={root} />),
  );
}
