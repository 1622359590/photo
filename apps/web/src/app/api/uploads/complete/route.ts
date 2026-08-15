import {
  createPhotoAfterUpload,
  enqueueRejectedUploadCleanup,
  getEventBySlug,
  getStorageSettings,
} from "@team-photo/db";
import { createOssAdapter, decryptSecret, isAllowedUploadType, masterKeyFromBase64 } from "@team-photo/oss";

import { getUploadSession } from "@/app/api/uploads/sign/route";
import { createCompleteUploadHandler } from "@/server/uploads/complete-handler";
import { uploadSessionKeyFromBase64 } from "@/server/uploads/token";

export const POST = createCompleteUploadHandler({
  getUploadSession,
  getEventBySlug,
  sessionKey: () => uploadSessionKeyFromBase64(requiredSessionKey()),
  getStorageSettings,
  createAdapter: (settings) =>
    createOssAdapter({
      region: settings.region,
      endpoint: settings.endpoint,
      bucket: settings.bucket,
      accessKeyId: settings.accessKeyId,
      accessKeySecret: decryptSecret(
        settings.secretEnvelope,
        masterKeyFromBase64(requiredOssMasterKey()),
        settings.id,
      ),
    }),
  enqueueRejectedCleanup: enqueueRejectedUploadCleanup,
  createPhotoAfterUpload,
  isAllowedUploadType,
});

function requiredSessionKey(): string {
  const value = process.env.UPLOAD_SESSION_KEY_B64;
  if (!value) throw new Error("UPLOAD_SESSION_KEY_B64 is required");
  return value;
}

function requiredOssMasterKey(): string {
  const value = process.env.OSS_MASTER_KEY_B64;
  if (!value) throw new Error("OSS_MASTER_KEY_B64 is required");
  return value;
}
