import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";

import {
  completeJob,
  completeRejectedUploadCleanup,
  enqueueRejectedUploadCleanup,
  failJob,
  getStorageSettings,
  leaseNextJob,
  leaseNextRejectedUploadCleanup,
  rescheduleRejectedUploadCleanup,
  type CompletedMedia,
  type MediaJobRecord,
} from "@team-photo/db";
import {
  createOssAdapter,
  decryptSecret,
  masterKeyFromBase64,
  type OssAdapter,
  type StorageConnectionSettings,
} from "@team-photo/oss";

import { deriveImage, type DerivedImage } from "./derivatives";

const IMAGE_TIMEOUT_MS = 30_000;
const CLEANUP_MAX_BACKOFF_SECONDS = 300;

type MediaStorageAdapter = Pick<OssAdapter, "get" | "put" | "delete">;
type LeasedMediaJob = Pick<
  MediaJobRecord,
  "id" | "eventId" | "photoId" | "originalKey" | "originalContentType" | "attempts"
>;

export type ProcessLeasedMediaJobDependencies = {
  loadStorage: () => Promise<{ adapter: MediaStorageAdapter; storageSettingsId: string }>;
  derive: (inputPath: string, outputDir: string) => Promise<DerivedImage>;
  attemptDiscriminator: () => string;
  complete: (jobId: string, leaseOwner: string, result: CompletedMedia) => Promise<boolean>;
  fail: (jobId: string, leaseOwner: string, safeMessage: string) => Promise<boolean>;
  enqueueCleanup: (input: {
    objectKey: string;
    storageSettingsId: string;
    safeError: string;
  }) => Promise<unknown>;
};

export async function processNextMediaJob(workerId: string): Promise<boolean> {
  const job = await leaseNextJob(workerId, 60);
  if (!job) return false;
  await processLeasedMediaJob(job, workerId, productionDependencies);
  return true;
}

export async function processLeasedMediaJob(
  job: LeasedMediaJob,
  workerId: string,
  dependencies: ProcessLeasedMediaJobDependencies,
): Promise<void> {
  let storage: { adapter: MediaStorageAdapter; storageSettingsId: string } | undefined;
  let directory: string | undefined;
  const uploadedKeys: string[] = [];
  try {
    storage = await dependencies.loadStorage();
    directory = await mkdtemp(join(tmpdir(), "team-photo-media-"));
    const inputPath = join(directory, `original${extensionFromKey(job.originalKey)}`);
    await writeFile(inputPath, objectBody(await storage.adapter.get(job.originalKey)));
    const derived = await withTimeout(dependencies.derive(inputPath, directory), IMAGE_TIMEOUT_MS);
    const prefix = `derived/${job.eventId}/${job.photoId}/attempt-${job.attempts}-${dependencies.attemptDiscriminator()}`;
    const thumbnailKey = `${prefix}/thumb.jpg`;
    const displayKey = `${prefix}/display.jpg`;
    await storage.adapter.put(thumbnailKey, await readFile(derived.thumbnailPath));
    uploadedKeys.push(thumbnailKey);
    await storage.adapter.put(displayKey, await readFile(derived.displayPath));
    uploadedKeys.push(displayKey);
    const completed = await dependencies.complete(job.id, workerId, {
      thumbnailKey,
      displayKey,
      width: derived.width,
      height: derived.height,
    });
    if (!completed) throw new Error("媒体任务租约已失效");
  } catch (error) {
    if (storage) await removeUploadedDerivatives(storage, uploadedKeys, dependencies);
    await dependencies.fail(job.id, workerId, safeImageError(error));
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true });
  }
}

export async function processNextRejectedUploadCleanup(workerId: string): Promise<boolean> {
  const cleanup = await leaseNextRejectedUploadCleanup({
    leaseOwner: workerId,
    leaseExpiresAt: new Date(Date.now() + 60_000),
  });
  if (!cleanup) return false;

  try {
    const settings = await getStorageSettings();
    if (!settings || settings.id !== cleanup.storageSettingsId) {
      throw new Error("存储配置已变更，无法清理拒绝上传的文件");
    }
    const adapter = storageAdapter(settings);
    await adapter.delete(cleanup.objectKey);
    await completeRejectedUploadCleanup({ id: cleanup.id, leaseOwner: workerId });
  } catch (error) {
    await rescheduleRejectedUploadCleanup({
      id: cleanup.id,
      leaseOwner: workerId,
      availableAt: new Date(Date.now() + cleanupBackoffMilliseconds(cleanup.attempts)),
      safeError: safeCleanupError(error),
    });
  }
  return true;
}

export function cleanupBackoffMilliseconds(attempts: number): number {
  return Math.min(CLEANUP_MAX_BACKOFF_SECONDS, 2 ** Math.max(0, attempts)) * 1_000;
}

const productionDependencies: ProcessLeasedMediaJobDependencies = {
  loadStorage: loadMediaStorage,
  derive: deriveImage,
  attemptDiscriminator: randomUUID,
  complete: completeJob,
  fail: failJob,
  enqueueCleanup: enqueueRejectedUploadCleanup,
};

async function removeUploadedDerivatives(
  storage: { adapter: MediaStorageAdapter; storageSettingsId: string },
  uploadedKeys: readonly string[],
  dependencies: ProcessLeasedMediaJobDependencies,
): Promise<void> {
  for (const objectKey of uploadedKeys) {
    try {
      await storage.adapter.delete(objectKey);
    } catch {
      try {
        await dependencies.enqueueCleanup({
          objectKey,
          storageSettingsId: storage.storageSettingsId,
          safeError: "派生照片清理失败，将稍后重试",
        });
      } catch {
        // The media job failure records the user-safe processing error; cleanup remains best-effort here.
      }
    }
  }
}

async function loadMediaStorage(): Promise<{ adapter: MediaStorageAdapter; storageSettingsId: string }> {
  const settings = await getStorageSettings();
  if (!settings) throw new Error("尚未配置对象存储");
  return { adapter: storageAdapter(settings), storageSettingsId: settings.id };
}

function storageAdapter(settings: {
  id: string;
  region: string;
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretEnvelope: { nonce: string; ciphertext: string; authTag: string };
}): OssAdapter {
  return createOssAdapter({
    region: settings.region,
    endpoint: settings.endpoint,
    bucket: settings.bucket,
    accessKeyId: settings.accessKeyId,
    accessKeySecret: decryptSecret(settings.secretEnvelope, masterKey(), settings.id),
  } satisfies StorageConnectionSettings);
}

function masterKey(): Buffer {
  const encoded = process.env.OSS_MASTER_KEY_B64;
  if (!encoded) throw new Error("OSS_MASTER_KEY_B64 is required");
  return masterKeyFromBase64(encoded);
}

function objectBody(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) return value;
  if (typeof value === "string") return Buffer.from(value);
  if (value && typeof value === "object" && "content" in value) {
    const content = value.content;
    if (Buffer.isBuffer(content)) return content;
    if (content instanceof Uint8Array) return Buffer.from(content);
    if (typeof content === "string") return Buffer.from(content);
  }
  throw new Error("OSS 下载响应无效");
}

function extensionFromKey(objectKey: string): string {
  const extension = extname(objectKey);
  return extension ? extension : ".jpg";
}

function safeImageError(error: unknown): string {
  if (error instanceof Error && error.message === "当前服务器不支持 HEIC 解码，可保留原片并稍后重试") {
    return error.message;
  }
  return "图片处理失败，请稍后重试";
}

function safeCleanupError(error: unknown): string {
  if (error instanceof Error && error.message === "存储配置已变更，无法清理拒绝上传的文件") {
    return error.message;
  }
  return "拒绝上传文件清理失败，将稍后重试";
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error("图片处理超时")), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
