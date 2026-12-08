import { requireOptionalNativeModule } from "expo";
import {
  onDeviceSpeechModelUrl,
  type OnDeviceSpeechModel,
} from "../features/voice-input/onDeviceSpeechModels";
import type {
  OnDeviceModelDownloadProgressEvent,
  OnDeviceSpeechModelState,
  OnDeviceSpeechModelStatus,
} from "./onDeviceSpeechModels";

export type {
  OnDeviceModelDownloadProgressEvent,
  OnDeviceSpeechModelState,
  OnDeviceSpeechModelStatus,
};

interface NativeLocalModelSpec {
  readonly id: string;
  readonly url: string;
  readonly filename: string;
  readonly size: number;
  readonly sha256: string;
}

interface NativeLocalModelModule {
  isLocalModelEngineSupported?: () => boolean;
  listLocalModels?: (
    specs: ReadonlyArray<NativeLocalModelSpec>,
  ) => Promise<ReadonlyArray<OnDeviceSpeechModelStatus>>;
  downloadLocalModel?: (
    modelId: string,
    url: string,
    filename: string,
    size: number,
    sha256: string,
  ) => Promise<void>;
  cancelLocalModelDownload?: (modelId: string, filename: string | null) => Promise<void>;
  removeLocalModel?: (modelId: string, filename: string) => Promise<void>;
  unloadLocalModel?: () => Promise<void>;
  addListener?: (
    eventName: "onLocalModelDownloadProgress",
    listener: (event: OnDeviceModelDownloadProgressEvent) => void,
  ) => { remove(): void };
}

const native = requireOptionalNativeModule<NativeLocalModelModule>("T3VoiceTranscription");

function toSpec(model: OnDeviceSpeechModel): NativeLocalModelSpec {
  return {
    id: model.id,
    url: onDeviceSpeechModelUrl(model),
    filename: model.filename,
    size: model.size,
    sha256: model.sha256,
  };
}

export function isOnDeviceSpeechModelEngineSupported(): boolean {
  return native?.isLocalModelEngineSupported?.() === true;
}

export async function listOnDeviceSpeechModels(
  models: readonly OnDeviceSpeechModel[],
): Promise<ReadonlyArray<OnDeviceSpeechModelStatus>> {
  if (!native?.listLocalModels) {
    return models.map((model) => ({ id: model.id, state: "downloadable", downloaded: 0 }));
  }
  return await native.listLocalModels(models.map(toSpec));
}

export async function downloadOnDeviceSpeechModel(model: OnDeviceSpeechModel): Promise<void> {
  if (!native?.downloadLocalModel) return;
  await native.downloadLocalModel(
    model.id,
    onDeviceSpeechModelUrl(model),
    model.filename,
    model.size,
    model.sha256,
  );
}

export async function cancelOnDeviceSpeechModelDownload(model: OnDeviceSpeechModel): Promise<void> {
  if (!native?.cancelLocalModelDownload) return;
  await native.cancelLocalModelDownload(model.id, model.filename);
}

export async function removeOnDeviceSpeechModel(model: OnDeviceSpeechModel): Promise<void> {
  if (!native?.removeLocalModel) return;
  await native.removeLocalModel(model.id, model.filename);
}

export async function unloadOnDeviceSpeechModel(): Promise<void> {
  if (!native?.unloadLocalModel) return;
  await native.unloadLocalModel();
}

export function subscribeOnDeviceModelDownloadProgress(
  listener: (event: OnDeviceModelDownloadProgressEvent) => void,
): { remove(): void } {
  return (
    native?.addListener?.("onLocalModelDownloadProgress", listener) ?? {
      remove() {},
    }
  );
}
