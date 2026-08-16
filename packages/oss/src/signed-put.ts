import { randomUUID } from "node:crypto";

import { createOssAdapter, type SignedPutRequest } from "./client";
import { decryptSecret, masterKeyFromBase64 } from "./settings-crypto";

const signedPutLifetimeMs = 15 * 60 * 1_000;

const standardUploadContentTypes = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

const rawUploadContentTypes = new Set([
  "image/x-adobe-dng",
  "image/x-canon-cr2",
  "image/x-nikon-nef",
  "image/x-sony-arw",
]);

const rawFileExtensions = new Set([".dng", ".cr2", ".nef", ".arw"]);

export type IssueSignedPutInput = {
  eventId: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
};

type SignableStorageSettings = {
  maxFileBytes: number;
};

type SignedPutDependencies<Settings extends SignableStorageSettings> = {
  now?: () => Date;
  randomUUID?: () => string;
  getEventById(eventId: string): Promise<{ id: string; acceptingUploads: boolean } | null>;
  getStorageSettings(): Promise<Settings | null>;
  signPut(request: SignedPutRequest & { settings: Settings }): Promise<{ url: string }>;
};

export function createSignedPutIssuer<Settings extends SignableStorageSettings>(
  dependencies: SignedPutDependencies<Settings>,
): (input: IssueSignedPutInput) => Promise<{
  objectKey: string;
  url: string;
  headers: Record<string, string>;
  expiresAt: string;
}> {
  const now = dependencies.now ?? (() => new Date());
  const newUuid = dependencies.randomUUID ?? randomUUID;

  return async (input) => {
    const event = await dependencies.getEventById(input.eventId);
    if (!event) throw new Error("活动不存在");
    if (!event.acceptingUploads) throw new Error("当前活动已暂停上传");

    const settings = await dependencies.getStorageSettings();
    if (!settings) throw new Error("尚未配置对象存储");
    if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 1) {
      throw new Error("文件大小无效");
    }
    if (input.sizeBytes > settings.maxFileBytes) {
      throw new Error("文件超过存储设置的大小上限");
    }
    const contentType = input.contentType.trim().toLowerCase();
    if (!isAllowedUploadType(contentType, input.fileName)) {
      throw new Error("不支持的文件类型");
    }

    const issuedAt = now();
    const expiresAt = new Date(issuedAt.getTime() + signedPutLifetimeMs);
    const objectKey = `originals/${event.id}/${newUuid()}/source`;
    const headers = { "Content-Type": contentType };
    const signed = await dependencies.signPut({ objectKey, headers, expiresAt, settings });

    return {
      objectKey,
      url: signed.url,
      headers,
      expiresAt: expiresAt.toISOString(),
    };
  };
}

export function isAllowedUploadType(contentType: string, fileName: string): boolean {
  if (standardUploadContentTypes.has(contentType) || rawUploadContentTypes.has(contentType)) {
    return true;
  }
  return contentType === "application/octet-stream" && hasRawExtension(fileName);
}

function hasRawExtension(fileName: string): boolean {
  const normalizedFileName = fileName.trim().toLowerCase();
  return [...rawFileExtensions].some((extension) => normalizedFileName.endsWith(extension));
}

export async function issueSignedPut(input: IssueSignedPutInput): Promise<{
  objectKey: string;
  url: string;
  headers: Record<string, string>;
  expiresAt: string;
}> {
  const { getUploadSigningContext } = await import("@team-photo/db/node");
  const context = await getUploadSigningContext(input.eventId);
  const issuer = createSignedPutIssuer({
    getEventById: async () => context.event,
    getStorageSettings: async () => context.settings,
    async signPut({ objectKey, headers, expiresAt, settings }) {
      const masterKey = masterKeyFromBase64(requiredEnvironment("OSS_MASTER_KEY_B64"));
      const adapter = createOssAdapter({
        region: settings.region,
        endpoint: settings.endpoint,
        bucket: settings.bucket,
        accessKeyId: settings.accessKeyId,
        accessKeySecret: decryptSecret(settings.secretEnvelope, masterKey, settings.id),
      });
      return adapter.signPut({ objectKey, headers, expiresAt });
    },
  });
  return issuer(input);
}

function requiredEnvironment(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}
