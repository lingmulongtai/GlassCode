import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

export const DESKTOP_STREAM_BASE_PATH = "/api/desktop-stream";
/** Big-endian ASCII "GCJP" frame prefix shared by native capture helpers and WebSocket clients. */
export const DESKTOP_STREAM_FRAME_MAGIC = 0x47434a50;

export const DesktopCaptureSourceKind = Schema.Literals(["display", "window"]);
export type DesktopCaptureSourceKind = typeof DesktopCaptureSourceKind.Type;

export const DesktopCaptureBounds = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
});
export type DesktopCaptureBounds = typeof DesktopCaptureBounds.Type;

export const DesktopCaptureSource = Schema.Struct({
  id: TrimmedNonEmptyString,
  kind: DesktopCaptureSourceKind,
  title: Schema.String,
  appName: Schema.String,
  bundleId: Schema.optional(Schema.String),
  processId: Schema.optional(Schema.Int),
  bounds: DesktopCaptureBounds,
  isPrimary: Schema.optional(Schema.Boolean),
  isBlender: Schema.optional(Schema.Boolean),
  displayIndex: Schema.optional(Schema.Int),
});
export type DesktopCaptureSource = typeof DesktopCaptureSource.Type;

export const DesktopParsecInfo = Schema.Struct({
  installed: Schema.Boolean,
  hostName: Schema.String,
  deepLinkUrl: Schema.String,
});
export type DesktopParsecInfo = typeof DesktopParsecInfo.Type;

export const DesktopStreamPlatform = Schema.Literals(["darwin", "win32", "linux", "other"]);
export type DesktopStreamPlatform = typeof DesktopStreamPlatform.Type;

export const DesktopPermissionState = Schema.Literals(["granted", "denied", "unknown"]);
export type DesktopPermissionState = typeof DesktopPermissionState.Type;

export const DesktopPreferredEncoding = Schema.Literals(["jpeg", "h264"]);
export type DesktopPreferredEncoding = typeof DesktopPreferredEncoding.Type;

export const DesktopStreamCapabilities = Schema.Struct({
  supported: Schema.Boolean,
  platform: DesktopStreamPlatform,
  canCaptureDisplays: Schema.Boolean,
  canCaptureWindows: Schema.Boolean,
  canControlInput: Schema.Boolean,
  screenRecordingPermission: Schema.optional(DesktopPermissionState),
  accessibilityPermission: Schema.optional(DesktopPermissionState),
  preferredEncoding: DesktopPreferredEncoding,
  parsec: DesktopParsecInfo,
  reason: Schema.optional(Schema.String),
});
export type DesktopStreamCapabilities = typeof DesktopStreamCapabilities.Type;

export const DesktopStreamListSourcesInput = Schema.Struct({});
export type DesktopStreamListSourcesInput = typeof DesktopStreamListSourcesInput.Type;

export const DesktopStreamListSourcesOutput = Schema.Struct({
  sources: Schema.Array(DesktopCaptureSource),
  capabilities: DesktopStreamCapabilities,
});
export type DesktopStreamListSourcesOutput = typeof DesktopStreamListSourcesOutput.Type;

export const DesktopStreamFocusWindowInput = Schema.Struct({
  sourceId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
});
export type DesktopStreamFocusWindowInput = typeof DesktopStreamFocusWindowInput.Type;

export const DesktopStreamFocusWindowOutput = Schema.Struct({
  ok: Schema.Boolean,
});
export type DesktopStreamFocusWindowOutput = typeof DesktopStreamFocusWindowOutput.Type;

export const DesktopStreamMouseButton = Schema.Literals(["left", "middle", "right"]);
export type DesktopStreamMouseButton = typeof DesktopStreamMouseButton.Type;

export const DesktopStreamModifiers = Schema.Struct({
  shift: Schema.optional(Schema.Boolean),
  ctrl: Schema.optional(Schema.Boolean),
  alt: Schema.optional(Schema.Boolean),
  meta: Schema.optional(Schema.Boolean),
});
export type DesktopStreamModifiers = typeof DesktopStreamModifiers.Type;

export class DesktopStreamError extends Schema.TaggedError<DesktopStreamError>()(
  "DesktopStreamError",
  {
    operation: Schema.Literals(["listSources", "focusWindow", "stream"]),
    reason: Schema.Literals([
      "unsupported_platform",
      "permission_denied",
      "helper_compile_failed",
      "helper_failed",
      "source_not_found",
      "unavailable",
    ]),
    permission: Schema.optional(Schema.Literals(["screenRecording", "accessibility"])),
    exitCode: Schema.optional(Schema.Int),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "unsupported_platform":
        return "Desktop streaming is not supported on this host platform.";
      case "permission_denied":
        return this.permission === "accessibility"
          ? "Accessibility permission is required on this host for remote input control."
          : "Screen Recording permission is required on this host to capture the desktop.";
      case "helper_compile_failed":
        return "Could not compile the native desktop capture helper on this host.";
      case "source_not_found":
        return "The requested display or window could not be found.";
      case "unavailable":
        return "Desktop streaming service is currently unavailable.";
      case "helper_failed":
        return `Desktop capture ${this.operation} failed${this.exitCode === undefined ? "" : ` (exit code ${this.exitCode})`}.`;
    }
  }
}
