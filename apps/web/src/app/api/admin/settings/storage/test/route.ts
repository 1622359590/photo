import { getStorageSettings } from "@team-photo/db";
import {
  decryptSecret,
  masterKeyFromBase64,
  testStorageConnection,
  type StorageConnectionSettings,
} from "@team-photo/oss";
import { NextResponse } from "next/server";

import { requireAdmin } from "@/server/auth/require-admin";
import { createStorageConnectionTestHandler } from "./storage-connection-handler";

export { createStorageConnectionTestHandler } from "./storage-connection-handler";

const postConnectionTest = createStorageConnectionTestHandler({
  requireAdmin,
  getStorageSettings,
  toConnectionSettings(settings) {
    return {
      region: settings.region,
      endpoint: settings.endpoint,
      bucket: settings.bucket,
      publicDomain: settings.publicDomain,
      accessKeyId: settings.accessKeyId,
      accessKeySecret: decryptSecret(settings.secretEnvelope, masterKey(), settings.id),
    };
  },
  testStorageConnection,
  logError: (message) => console.error(message),
});

export async function POST(request: Request): Promise<Response> {
  const response = await postConnectionTest();
  if (!isFormRequest(request)) return response;
  const connection = response.ok ? "ok" : "failed";
  return NextResponse.redirect(
    new URL(`/admin/settings/storage?connection=${connection}`, request.url),
    303,
  );
}

function isFormRequest(request: Request): boolean {
  return request.headers.get("content-type")?.includes("application/x-www-form-urlencoded") ?? false;
}

function masterKey(): Buffer {
  const encoded = process.env.OSS_MASTER_KEY_B64;
  if (!encoded) throw new Error("OSS_MASTER_KEY_B64 is required");
  return masterKeyFromBase64(encoded);
}
