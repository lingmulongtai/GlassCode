import type { OnDeviceSpeechModel } from "../features/voice-input/onDeviceSpeechModels";

export type OnDeviceSpeechModelState = "installed" | "downloading" | "verifying" | "downloadable";

export interface OnDeviceSpeechModelStatus {
  readonly id: string;
  readonly state: OnDeviceSpeechModelState;
  readonly downloaded: number;
}

export interface OnDeviceModelDownloadProgressEvent {
  readonly modelId: string;
  readonly state: OnDeviceSpeechModelState;
  readonly downloaded: number;
  readonly total: number;
}

export function isOnDeviceSpeechModelEngineSupported(): boolean {
  return false;
}

export async function listOnDeviceSpeechModels(
  _models: readonly OnDeviceSpeechModel[],
): Promise<ReadonlyArray<OnDeviceSpeechModelStatus>> {
  return [];
}

export async function downloadOnDeviceSpeechModel(_model: OnDeviceSpeechModel): Promise<void> {}

export async function cancelOnDeviceSpeechModelDownload(
  _model: OnDeviceSpeechModel,
): Promise<void> {}

export async function removeOnDeviceSpeechModel(_model: OnDeviceSpeechModel): Promise<void> {}

export async function unloadOnDeviceSpeechModel(): Promise<void> {}

export function subscribeOnDeviceModelDownloadProgress(
  _listener: (event: OnDeviceModelDownloadProgressEvent) => void,
): { remove(): void } {
  return { remove() {} };
}
