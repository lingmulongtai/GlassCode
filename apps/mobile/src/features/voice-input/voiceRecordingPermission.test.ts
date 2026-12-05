import { expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  state: "active",
  listeners: new Set<(state: string) => void>(),
  get: vi.fn<() => Promise<{ granted: boolean; canAskAgain: boolean }>>(async () => ({
    granted: false,
    canAskAgain: true,
  })),
  request: vi.fn<() => Promise<{ granted: boolean; canAskAgain: boolean }>>(),
}));

vi.mock("expo-audio", () => ({
  getRecordingPermissionsAsync: mocks.get,
  requestRecordingPermissionsAsync: mocks.request,
}));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  AppState: {
    get currentState() {
      return mocks.state;
    },
    addEventListener: (_event: string, listener: (state: string) => void) => {
      mocks.listeners.add(listener);
      return { remove: () => mocks.listeners.delete(listener) };
    },
  },
}));

import { createVoiceRecordingPermission } from "./voiceRecordingPermission";

function changeAppState(state: string) {
  mocks.state = state;
  mocks.listeners.forEach((listener) => listener(state));
}

it("keeps dictation alive while Android's permission activity backgrounds the app", async () => {
  const permission = Promise.withResolvers<{ granted: boolean; canAskAgain: boolean }>();
  mocks.request.mockReturnValue(permission.promise);
  const interrupted = vi.fn();
  const recording = createVoiceRecordingPermission(interrupted);
  let settled = false;
  const result = recording.requestPermission().then((value) => {
    settled = true;
    return value;
  });

  changeAppState("background");
  permission.resolve({ granted: true, canAskAgain: true });
  await Promise.resolve();
  expect(settled).toBe(false);
  changeAppState("active");
  expect(await result).toMatchObject({ granted: true });
  expect(interrupted).not.toHaveBeenCalled();

  changeAppState("background");
  expect(interrupted).toHaveBeenCalledOnce();
  recording.dispose();
});

it("fast-paths already-granted microphone permission without invoking the OS request", async () => {
  mocks.request.mockClear();
  mocks.get.mockResolvedValueOnce({ granted: true, canAskAgain: true });
  const recording = createVoiceRecordingPermission(vi.fn());
  try {
    expect(await recording.requestPermission()).toEqual({ granted: true, canAskAgain: true });
    expect(mocks.request).not.toHaveBeenCalled();
  } finally {
    recording.dispose();
  }
});
