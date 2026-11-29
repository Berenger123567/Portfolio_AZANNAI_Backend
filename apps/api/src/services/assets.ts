import fs from "node:fs/promises";
import path from "node:path";
import { env } from "../env";

export type Asset = {
  bytes: Buffer;
  mimeType: string;
};

const MAX_ASSET_BYTES = 20 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;

function mimeFromPath(value: string) {
  const extension = path.extname(value).toLowerCase();

  switch (extension) {
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    case ".gif":
      return "image/gif";
    case ".svg":
      return "image/svg+xml";
    case ".pdf":
      return "application/pdf";
    default:
      return "application/octet-stream";
  }
}

function localFilePath(url: string, publicId: string | null | undefined) {
  let relative: string | null = null;

  if (publicId?.startsWith("local:")) {
    relative = publicId.slice("local:".length);
  } else if (url.startsWith("/uploads/")) {
    relative = url.slice("/uploads/".length);
  }

  if (!relative) {
    return null;
  }

  const uploadRoot = path.resolve(env.uploadDir);
  const absolutePath = path.resolve(uploadRoot, relative);

  if (!absolutePath.startsWith(uploadRoot + path.sep)) {
    return null;
  }

  return absolutePath;
}

export async function loadAsset(
  url: string | null | undefined,
  publicId: string | null | undefined = null,
): Promise<Asset | null> {
  if (!url || !url.trim()) {
    return null;
  }

  try {
    const localPath = localFilePath(url, publicId);

    if (localPath) {
      const bytes = await fs.readFile(localPath);
      return bytes.length <= MAX_ASSET_BYTES
        ? { bytes, mimeType: mimeFromPath(localPath) }
        : null;
    }

    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }

    const response = await fetch(parsed, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      return null;
    }

    const declaredSize = Number(response.headers.get("content-length"));
    if (Number.isFinite(declaredSize) && declaredSize > MAX_ASSET_BYTES) {
      return null;
    }

    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > MAX_ASSET_BYTES) {
      return null;
    }

    const mimeType =
      response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ??
      mimeFromPath(parsed.pathname);

    return { bytes, mimeType };
  } catch {
    return null;
  }
}
