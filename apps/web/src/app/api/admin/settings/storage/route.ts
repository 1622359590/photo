import { randomUUID } from "node:crypto";

import {
  getStorageSettings,
  lockStorageSettingsForSave,
  saveStorageSettings,
  withTransaction,
} from "@team-photo/db";
import {
  encryptSecret,
  masterKeyFromBase64,
  publicStorageSettings,
} from "@team-photo/oss";
import { NextResponse } from "next/server";

import { requireAdmin } from "@/server/auth/require-admin";
import {
  StorageLocationFrozenError,
  storageSettingsInputSchema,
  validateStorageSettingsMutation,
} from "@/server/storage-settings-policy";

export { storageSettingsInputSchema } from "@/server/storage-settings-policy";

export async function GET(): Promise<Response> {
  await requireAdmin();
  const settings = await getStorageSettings();
  return NextResponse.json({
    settings: settings ? publicStorageSettings(settings) : null,
  });
}

export async function POST(request: Request): Promise<Response> {
  await requireAdmin();
  const parsed = storageSettingsInputSchema.safeParse(await readStorageSettingsPayload(request));
  if (!parsed.success) {
    return NextResponse.json(
      { fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }

  try {
    const settings = await withTransaction(async (client) => {
      const state = await lockStorageSettingsForSave(client);
      const current = state.current;
      validateStorageSettingsMutation({
        current,
        next: parsed.data,
        hasObjectState: state.hasObjectState,
      });
      const id = current?.id ?? randomUUID();
      const secret = parsed.data.secret.trim();
      if (!secret && !current) throw new MissingSecretError();
      const secretEnvelope = secret
        ? encryptSecret(secret, masterKey(), id)
        : current!.secretEnvelope;

      return saveStorageSettings(
        {
          id,
          region: parsed.data.region,
          endpoint: parsed.data.endpoint,
          bucket: parsed.data.bucket,
          publicDomain: parsed.data.publicDomain || null,
          accessKeyId: parsed.data.accessKeyId,
          secretEnvelope,
          maxFileBytes: parsed.data.maxFileBytes,
        },
        client,
      );
    });
    if (isFormRequest(request)) {
      return NextResponse.redirect(new URL("/admin/settings/storage", request.url), 303);
    }
    return NextResponse.json({ settings: publicStorageSettings(settings) });
  } catch (error) {
    if (error instanceof MissingSecretError) {
      return NextResponse.json(
        { fieldErrors: { secret: ["首次配置必须填写 Secret"] } },
        { status: 400 },
      );
    }
    if (error instanceof StorageLocationFrozenError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}

export async function readStorageSettingsPayload(request: Request): Promise<unknown> {
  if (!isFormRequest(request)) {
    return request.json();
  }
  return Object.fromEntries(await request.formData());
}

function isFormRequest(request: Request): boolean {
  return request.headers.get("content-type")?.includes("application/x-www-form-urlencoded") ?? false;
}

function masterKey(): Buffer {
  const encoded = process.env.OSS_MASTER_KEY_B64;
  if (!encoded) throw new Error("OSS_MASTER_KEY_B64 is required");
  return masterKeyFromBase64(encoded);
}

class MissingSecretError extends Error {}
