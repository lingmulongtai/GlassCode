export type PrefetchNetworkClass = "wifi" | "cellular" | "offline" | "unknown";

export function classifyPrefetchNetworkState(state: {
  readonly isConnected?: boolean | null | undefined;
  readonly type?: string | null | undefined;
}): PrefetchNetworkClass {
  if (state.isConnected === false) return "offline";
  if (state.isConnected !== true) return "unknown";
  switch (state.type?.toUpperCase()) {
    case "WIFI":
    case "ETHERNET":
      return "wifi";
    case "CELLULAR":
      return "cellular";
    case "NONE":
      return "offline";
    default:
      return "unknown";
  }
}

let currentNetworkClass: PrefetchNetworkClass = "unknown";
const listeners = new Set<(next: PrefetchNetworkClass) => void>();

export function getPrefetchNetworkClass(): PrefetchNetworkClass {
  return currentNetworkClass;
}

export function setPrefetchNetworkClass(next: PrefetchNetworkClass): void {
  if (next === currentNetworkClass) return;
  currentNetworkClass = next;
  for (const listener of listeners) {
    listener(next);
  }
}

export function subscribePrefetchNetworkClass(
  listener: (next: PrefetchNetworkClass) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
