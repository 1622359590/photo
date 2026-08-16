import { z } from "zod";

export const storageSettingsInputSchema = z.object({
  region: z.string().trim().min(1).max(200),
  endpoint: z.string().trim().min(1).max(500),
  bucket: z.string().trim().min(1).max(200),
  publicDomain: z.string().trim().max(500).default("").refine(
    (value) => value === "" || isHttpsUrl(value),
    "访问域名必须为空或有效的 HTTPS URL",
  ),
  accessKeyId: z.string().trim().min(1).max(500),
  secret: z.string().max(1_024).default(""),
  maxFileBytes: z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER).default(500_000_000),
});

export type StorageSettingsInput = z.infer<typeof storageSettingsInputSchema>;

export function parseStorageSettingsInput(input: unknown): StorageSettingsInput {
  return storageSettingsInputSchema.parse(input);
}

export function validateStorageSettingsMutation(input: {
  current: { region: string; endpoint: string; bucket: string; accessKeyId: string } | null;
  next: Pick<StorageSettingsInput, "region" | "endpoint" | "bucket" | "accessKeyId" | "secret"> &
    Partial<Pick<StorageSettingsInput, "publicDomain" | "maxFileBytes">>;
  hasObjectState: boolean;
}): void {
  if (!input.current || !input.hasObjectState) return;
  const immutableChanged =
    input.next.region !== input.current.region ||
    input.next.endpoint !== input.current.endpoint ||
    input.next.bucket !== input.current.bucket ||
    input.next.accessKeyId !== input.current.accessKeyId ||
    input.next.secret.trim().length > 0;
  if (immutableChanged) {
    throw new StorageLocationFrozenError();
  }
}

export class StorageLocationFrozenError extends Error {
  constructor() {
    super("已签发上传或已有照片、清理任务，不能修改 Region、Endpoint、Bucket 或访问凭据");
  }
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}
