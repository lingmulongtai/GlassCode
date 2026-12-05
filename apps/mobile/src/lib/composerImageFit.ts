import { PROVIDER_SEND_TURN_MAX_IMAGE_BYTES } from "@t3tools/contracts";
import {
  downscalableImageMimeType,
  fitImageAttachmentSize,
} from "@t3tools/client-runtime/image-attachment-size";
import {
  IMAGE_DIMENSIONS_HEADER_BYTES,
  readImageDimensions,
  type ImageDimensions,
} from "@t3tools/shared/imageDimensions";
import { estimateBase64ByteSize } from "./base64";

const PHOTO_JPEG_QUALITY = 0.85;
const MAX_BYTE_LIMIT_SHRINKS = 3;

function shrinkToByteLimit(
  size: { readonly width: number; readonly height: number },
  bytes: number,
): { width: number; height: number } | null {
  if (bytes <= PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) return null;
  // Encoded size tracks pixel count, so scale each edge by the square root with some headroom.
  const scale = Math.sqrt(PROVIDER_SEND_TURN_MAX_IMAGE_BYTES / bytes) * 0.9;
  const next = {
    width: Math.max(1, Math.floor(size.width * scale)),
    height: Math.max(1, Math.floor(size.height * scale)),
  };
  return next.width < size.width || next.height < size.height ? next : null;
}

async function loadFileSystem() {
  try {
    return await import("expo-file-system");
  } catch {
    return null;
  }
}

/** Reads only the header prefix needed for image dimensions, keeping full files out of JS memory. */
async function readImageHeaderBytes(uri: string): Promise<Uint8Array | null> {
  if (uri.startsWith("data:")) return null;
  const fs = await loadFileSystem();
  if (!fs) return null;
  const file = new fs.File(uri);
  if (typeof file.open !== "function") return null;
  try {
    const reader = file.open(fs.FileMode.ReadOnly);
    try {
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (total < IMAGE_DIMENSIONS_HEADER_BYTES) {
        const chunk = await reader.readBytes(IMAGE_DIMENSIONS_HEADER_BYTES - total);
        if (chunk.byteLength === 0) break;
        chunks.push(chunk);
        total += chunk.byteLength;
      }
      if (chunks.length === 0) return null;
      if (chunks.length === 1) return chunks[0]!;
      const combined = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        combined.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return combined;
    } finally {
      reader.close();
    }
  } catch {
    return null;
  }
}

export async function renderPhoto(
  uri: string,
  format: "jpeg" | "png" = "jpeg",
): Promise<{ readonly uri: string; readonly sizeBytes: number }> {
  const [{ ImageManipulator, SaveFormat }, fs] = await Promise.all([
    import("expo-image-manipulator"),
    loadFileSystem(),
  ]);
  let image = await ImageManipulator.manipulate(uri).renderAsync();
  try {
    let size = fitImageAttachmentSize(image);
    for (let shrinks = 0; ; shrinks += 1) {
      if (size !== null) {
        const resized = await ImageManipulator.manipulate(image).resize(size).renderAsync();
        image.release();
        image = resized;
      }
      const saved = await image.saveAsync({
        format: format === "png" ? SaveFormat.PNG : SaveFormat.JPEG,
        compress: PHOTO_JPEG_QUALITY,
        base64: false,
      });
      const fileSize = fs ? new fs.File(saved.uri).size : null;
      const sizeBytes =
        fileSize !== null && fileSize > 0
          ? fileSize
          : saved.base64
            ? estimateBase64ByteSize(saved.base64)
            : 0;
      if (sizeBytes <= 0) {
        throw new Error("The rendered photo has no bytes.");
      }
      // PNG ignores compress, so a resampled PNG can encode larger than its original.
      size = shrinks < MAX_BYTE_LIMIT_SHRINKS ? shrinkToByteLimit(image, sizeBytes) : null;
      if (size === null) return { uri: saved.uri, sizeBytes };
      if (fs) {
        try {
          const discarded = new fs.File(saved.uri);
          if (discarded.exists) discarded.delete();
        } catch (error) {
          console.warn("[composer-images] could not remove discarded render", error);
        }
      }
    }
  } finally {
    image.release();
  }
}

function decodeBase64HeaderBytes(base64: string): Uint8Array {
  const header = atob(base64.slice(0, Math.ceil(IMAGE_DIMENSIONS_HEADER_BYTES / 3) * 4));
  const bytes = new Uint8Array(header.length);
  for (let index = 0; index < header.length; index += 1) bytes[index] = header.charCodeAt(index);
  return bytes;
}

/** Returns null to keep original bytes if they fit, use another format, or native rendering fails. */
export async function fitComposerImage(image: {
  readonly uri: string;
  readonly mimeType: string;
  readonly dimensions?: ImageDimensions | null;
  /** Optional fallback when `uri` is a data URL or non-readable provider URI. */
  readonly base64?: string;
}): Promise<{ readonly uri: string; readonly sizeBytes: number } | null> {
  const mimeType = downscalableImageMimeType(image.mimeType);
  if (mimeType === null) return null;
  try {
    const header =
      (await readImageHeaderBytes(image.uri)) ??
      (image.base64 !== undefined ? decodeBase64HeaderBytes(image.base64) : null);
    const dimensions =
      (header !== null ? readImageDimensions(header) : null) ?? image.dimensions ?? null;
    if (dimensions === null || fitImageAttachmentSize(dimensions) === null) return null;
    return await renderPhoto(image.uri, mimeType === "image/png" ? "png" : "jpeg");
  } catch (error) {
    console.warn("[composer-images] could not scale an oversized image", error);
    return null;
  }
}
