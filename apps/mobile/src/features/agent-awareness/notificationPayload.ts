export interface NotificationThreadRef {
  readonly environmentId: string;
  readonly threadId: string;
}

export interface PresentedNotificationLike {
  readonly date?: number;
  readonly request: {
    readonly identifier: string;
    readonly content: {
      readonly data?: Record<string, unknown>;
    };
  };
}

const FOREIGN_NOTIFICATION_PREFIX = "expo-notifications://foreign_notifications";
const NATIVE_ALERT_THREAD_TAG_PREFIX = "t3-agent-alert-thread:";

function dataFromNotificationResponse(response: unknown): Record<string, unknown> | null {
  if (typeof response !== "object" || response === null) {
    return null;
  }
  const notification = (response as { readonly notification?: unknown }).notification;
  if (typeof notification !== "object" || notification === null) {
    return null;
  }
  const request = (notification as { readonly request?: unknown }).request;
  if (typeof request !== "object" || request === null) {
    return null;
  }
  const content = (request as { readonly content?: unknown }).content;
  if (typeof content !== "object" || content === null) {
    return null;
  }
  const data = (content as { readonly data?: unknown }).data;
  return typeof data === "object" && data !== null ? (data as Record<string, unknown>) : null;
}

function identifierFromNotificationResponse(response: unknown): string | null {
  if (typeof response !== "object" || response === null) {
    return null;
  }
  const notification = (response as { readonly notification?: unknown }).notification;
  if (typeof notification !== "object" || notification === null) {
    return null;
  }
  const request = (notification as { readonly request?: unknown }).request;
  if (typeof request !== "object" || request === null) {
    return null;
  }
  const identifier = (request as { readonly identifier?: unknown }).identifier;
  return typeof identifier === "string" ? identifier : null;
}

function encodeThreadDeepLink(input: {
  readonly environmentId: string;
  readonly threadId: string;
}): string | null {
  if (input.environmentId.length === 0 || input.threadId.length === 0) {
    return null;
  }
  try {
    return `/threads/${encodeURIComponent(input.environmentId)}/${encodeURIComponent(input.threadId)}`;
  } catch {
    return null;
  }
}

function normalizeThreadDeepLink(value: string): string | null {
  if (
    value.trim() !== value ||
    value.startsWith("//") ||
    value.includes("?") ||
    value.includes("#")
  ) {
    return null;
  }

  const parts = value.split("/");
  if (parts.length !== 4 || parts[0] !== "" || parts[1] !== "threads") {
    return null;
  }

  try {
    return encodeThreadDeepLink({
      environmentId: decodeURIComponent(parts[2] ?? ""),
      threadId: decodeURIComponent(parts[3] ?? ""),
    });
  } catch {
    return null;
  }
}

export function threadDeepLinkOnScreen(pathname: string): string | null {
  const match = /^\/threads\/([^/]+)\/([^/]+)(?:\/|$)/.exec(pathname);
  if (!match?.[1] || !match[2]) {
    return null;
  }
  return `/threads/${match[1]}/${match[2]}`;
}

export function extractAgentNotificationDeepLink(response: unknown): string | null {
  const data = dataFromNotificationResponse(response);
  const deepLink = data?.deepLink;
  if (typeof deepLink === "string") {
    if (deepLink === "/settings/tama3code") {
      return deepLink;
    }
    const normalizedDeepLink = normalizeThreadDeepLink(deepLink);
    if (normalizedDeepLink) {
      return normalizedDeepLink;
    }
  }

  const environmentId = data?.environmentId;
  const threadId = data?.threadId;
  if (typeof environmentId === "string" && typeof threadId === "string") {
    return encodeThreadDeepLink({ environmentId, threadId });
  }
  return null;
}

export function parseThreadDeepLink(deepLink: string): NotificationThreadRef | null {
  const normalized = normalizeThreadDeepLink(deepLink);
  if (!normalized) {
    return null;
  }
  const parts = normalized.split("/");
  try {
    const environmentId = decodeURIComponent(parts[2] ?? "");
    const threadId = decodeURIComponent(parts[3] ?? "");
    if (environmentId.length === 0 || threadId.length === 0) {
      return null;
    }
    return { environmentId, threadId };
  } catch {
    return null;
  }
}

function extractForeignThreadNotification(identifier: string): NotificationThreadRef | null {
  try {
    // React Native's URL reads no hostname from custom schemes, so match the query directly.
    const tag = decodeURIComponent(/[?&]tag=([^&]*)/.exec(identifier)?.[1] ?? "");
    if (!tag.startsWith(NATIVE_ALERT_THREAD_TAG_PREFIX)) {
      return null;
    }
    const tuple: unknown = JSON.parse(tag.slice(NATIVE_ALERT_THREAD_TAG_PREFIX.length));
    if (
      Array.isArray(tuple) &&
      tuple.length === 2 &&
      typeof tuple[0] === "string" &&
      typeof tuple[1] === "string" &&
      tuple[0].length > 0 &&
      tuple[1].length > 0
    ) {
      return { environmentId: tuple[0], threadId: tuple[1] };
    }
    return null;
  } catch {
    return null;
  }
}

export function extractPresentedThreadNotification(
  notification: PresentedNotificationLike,
): NotificationThreadRef | null {
  const identifier = notification?.request?.identifier;
  if (typeof identifier !== "string" || identifier.length === 0) {
    return null;
  }
  if (identifier.startsWith(FOREIGN_NOTIFICATION_PREFIX)) {
    return extractForeignThreadNotification(identifier);
  }
  const deepLink = extractAgentNotificationDeepLink({ notification });
  return deepLink ? parseThreadDeepLink(deepLink) : null;
}

export function routeAgentNotificationResponseOnce(input: {
  readonly handledResponseIds: Set<string>;
  readonly response: unknown;
  readonly navigate: (deepLink: string) => void;
}): void {
  const responseId = identifierFromNotificationResponse(input.response);
  if (responseId && input.handledResponseIds.has(responseId)) {
    return;
  }
  const deepLink =
    dataFromNotificationResponse(input.response)?.glasscodeUsageAlert === true
      ? "/settings/usage?tab=limits"
      : extractAgentNotificationDeepLink(input.response);
  if (deepLink) {
    input.navigate(deepLink);
  }
  if (responseId) {
    input.handledResponseIds.add(responseId);
  }
}
