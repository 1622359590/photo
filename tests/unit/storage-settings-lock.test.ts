import { describe, expect, it, vi } from "vitest";

import {
  lockStorageSettingsForSave,
  lockUploadSigningContext,
} from "../../packages/db/src/repositories/storage-settings";

describe("storage settings mutation fence", () => {
  it("treats a persisted signed-upload fence as object-backed state", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("AS has_object_state")) {
        return { rows: [{ has_object_state: sql.includes("location_frozen_at IS NOT NULL") }] };
      }
      if (sql.includes("FROM storage_settings")) return { rows: [] };
      return { rows: [] };
    });

    const state = await lockStorageSettingsForSave({ query } as never);

    expect(state.hasObjectState).toBe(true);
  });

  it("freezes the current storage row under the signing lock before returning it", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("pg_advisory_xact_lock")) return { rows: [] };
      if (sql.includes("FROM events")) {
        return { rows: [{ id: "00000000-0000-4000-8000-000000000001", accepting_uploads: true }] };
      }
      if (sql.includes("UPDATE storage_settings") && sql.includes("location_frozen_at")) {
        return {
          rows: [{
            id: "00000000-0000-4000-8000-000000000002",
            region: "oss-cn-hangzhou",
            endpoint: "https://oss-cn-hangzhou.aliyuncs.com",
            bucket: "team-photo",
            public_domain: null,
            access_key_id: "LTAI-example",
            secret_nonce: Buffer.alloc(12),
            secret_ciphertext: Buffer.from("ciphertext"),
            secret_auth_tag: Buffer.alloc(16),
            max_file_bytes: "500000000",
            created_at: new Date("2026-08-15T00:00:00.000Z"),
            updated_at: new Date("2026-08-15T00:00:00.000Z"),
          }],
        };
      }
      throw new Error(`unexpected query: ${sql}`);
    });

    const context = await lockUploadSigningContext(
      "00000000-0000-4000-8000-000000000001",
      { query } as never,
    );

    expect(context.event).toEqual({
      id: "00000000-0000-4000-8000-000000000001",
      acceptingUploads: true,
    });
    expect(context.settings?.bucket).toBe("team-photo");
  });
});
