import { NextResponse } from "next/server";
import { z } from "zod";

import { verifyUploadReceipt } from "./token";

const completeSchema = z.object({
  eventSlug: z.string().trim().regex(/^[a-z0-9-]{3,64}$/),
  objectKey: z.string().min(1).max(2_048),
  fileName: z.string().trim().min(1).max(1_024),
  contentType: z.string().trim().min(1).max(255),
  sizeBytes: z.number().int().positive(),
  expiresAt: z.string().datetime(),
  receipt: z.string().min(1),
});

type CompleteStorageSettings = { id: string; maxFileBytes: number };
type CompleteAdapter = { head(objectKey: string): Promise<unknown>; delete(objectKey: string): Promise<unknown> };

type CleanupEnqueuer = {
  enqueueRejectedCleanup: (input: {
    objectKey: string;
    storageSettingsId: string;
    safeError: string;
  }) => Promise<unknown>;
};

export function createCompleteUploadHandler<Settings extends CompleteStorageSettings>(dependencies: {
  getUploadSession: (eventSlug: string) => Promise<{ eventId: string } | null>;
  getEventBySlug: (eventSlug: string) => Promise<{ id: string } | null>;
  sessionKey: () => Buffer;
  now?: () => Date;
  getStorageSettings: () => Promise<Settings | null>;
  createAdapter: (settings: Settings) => CompleteAdapter;
} & CleanupEnqueuer & {
  isAllowedUploadType: (contentType: string, fileName: string) => boolean;
  createPhotoAfterUpload: (input: {
    eventId: string;
    eventSlug: string;
    originalKey: string;
    originalName: string;
    originalContentType: string;
    originalSizeBytes: number;
  }) => Promise<unknown | null>;
}): (request: Request) => Promise<Response> {
  const now = dependencies.now ?? (() => new Date());
  return async (request) => {
    const parsed = completeSchema.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ error: "上传完成信息无效" }, { status: 400 });
    const session = await dependencies.getUploadSession(parsed.data.eventSlug);
    if (!session) return NextResponse.json({ error: "上传会话已失效" }, { status: 401 });
    const input = { ...parsed.data, contentType: parsed.data.contentType.toLowerCase() };
    const receiptValid = verifyUploadReceipt({
      ...input,
      eventId: session.eventId,
      key: dependencies.sessionKey(),
    });
    if (!receiptValid) {
      return NextResponse.json({ error: "上传授权已失效" }, { status: 403 });
    }

    const settings = await dependencies.getStorageSettings();
    if (!settings) return NextResponse.json({ error: "尚未配置对象存储" }, { status: 400 });
    if (new Date(input.expiresAt).getTime() <= now().getTime()) {
      try {
        await dependencies.enqueueRejectedCleanup({
          objectKey: input.objectKey,
          storageSettingsId: settings.id,
          safeError: "expired signed upload receipt",
        });
      } catch {
        return NextResponse.json({ error: "上传授权已失效，清理任务入队失败" }, { status: 503 });
      }
      return NextResponse.json({ error: "上传授权已失效" }, { status: 403 });
    }
    const event = await dependencies.getEventBySlug(input.eventSlug);
    if (!event || event.id !== session.eventId) {
      return enqueueAuthenticatedObject(
        settings.id,
        input.objectKey,
        "event unavailable after signed upload",
        dependencies,
      );
    }
    const adapter = dependencies.createAdapter(settings);
    let headResult: unknown;
    try {
      headResult = await adapter.head(input.objectKey);
    } catch {
      return NextResponse.json({ error: "未找到已上传的文件" }, { status: 400 });
    }
    let metadata: { sizeBytes: number; contentType: string };
    try {
      metadata = readObjectMetadata(headResult);
    } catch {
      return rejectAndClean(adapter, settings.id, input.objectKey, dependencies);
    }
    const valid =
      metadata.sizeBytes === input.sizeBytes &&
      metadata.sizeBytes <= settings.maxFileBytes &&
      metadata.contentType === input.contentType &&
      dependencies.isAllowedUploadType(metadata.contentType, input.fileName);
    if (!valid) return rejectAndClean(adapter, settings.id, input.objectKey, dependencies);

    const photo = await dependencies.createPhotoAfterUpload({
      eventId: session.eventId,
      eventSlug: input.eventSlug,
      originalKey: input.objectKey,
      originalName: input.fileName,
      originalContentType: metadata.contentType,
      originalSizeBytes: metadata.sizeBytes,
    });
    if (!photo) {
      return enqueueAuthenticatedObject(
        settings.id,
        input.objectKey,
        "event unavailable during upload completion",
        dependencies,
      );
    }
    return NextResponse.json({ photo }, { status: 201 });
  };
}

async function enqueueAuthenticatedObject(
  storageSettingsId: string,
  objectKey: string,
  safeError: string,
  dependencies: CleanupEnqueuer,
): Promise<Response> {
  try {
    await dependencies.enqueueRejectedCleanup({ objectKey, storageSettingsId, safeError });
  } catch {
    return NextResponse.json({ error: "活动已变更，清理任务入队失败" }, { status: 503 });
  }
  return NextResponse.json({ error: "活动已变更，上传文件已进入清理队列" }, { status: 409 });
}

async function rejectAndClean(
  adapter: CompleteAdapter,
  storageSettingsId: string,
  objectKey: string,
  dependencies: CleanupEnqueuer,
): Promise<Response> {
  try {
    await adapter.delete(objectKey);
  } catch {
    try {
      await dependencies.enqueueRejectedCleanup({
        objectKey,
        storageSettingsId,
        safeError: "immediate rejected-upload deletion failed",
      });
    } catch {
      return NextResponse.json({ error: "文件已拒绝，但清理任务入队失败" }, { status: 503 });
    }
  }
  return NextResponse.json({ error: "文件大小或类型校验失败，已拒绝上传" }, { status: 400 });
}

export function readObjectMetadata(headResult: unknown): { sizeBytes: number; contentType: string } {
  const headers = headersFromHeadResult(headResult);
  const size = Number(headers["content-length"]);
  const contentType = headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase();
  if (!Number.isSafeInteger(size) || size < 1 || !contentType) throw new Error("OSS HeadObject 元数据无效");
  return { sizeBytes: size, contentType };
}

function headersFromHeadResult(value: unknown): Record<string, string> {
  if (typeof value !== "object" || value === null) throw new Error("OSS HeadObject 响应无效");
  const nested = "res" in value && typeof value.res === "object" && value.res !== null ? value.res : value;
  if (!("headers" in nested) || typeof nested.headers !== "object" || nested.headers === null) {
    throw new Error("OSS HeadObject 响应缺少 headers");
  }
  return Object.fromEntries(
    Object.entries(nested.headers).map(([name, headerValue]) => [name.toLowerCase(), String(headerValue)]),
  );
}
