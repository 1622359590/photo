import { describe, expect, it } from "vitest";

import { parseEnvironment } from "../../apps/web/src/server/env";

const valid = {
  DATABASE_URL: "postgresql://user:password@127.0.0.1:5432/team_photo",
  OSS_MASTER_KEY_B64: Buffer.alloc(32, 1).toString("base64"),
  APP_ORIGIN: "https://album.example.test",
  UPLOAD_SESSION_KEY_B64: Buffer.alloc(32, 2).toString("base64"),
};

describe("web environment", () => {
  it("accepts the complete production environment", () => {
    expect(parseEnvironment(valid)).toEqual(valid);
  });

  it.each(["DATABASE_URL", "OSS_MASTER_KEY_B64", "APP_ORIGIN", "UPLOAD_SESSION_KEY_B64"] as const)(
    "fails fast when %s is missing",
    (name) => {
      expect(() => parseEnvironment({ ...valid, [name]: undefined })).toThrow();
    },
  );

  it("rejects non-canonical master and upload-session key Base64", () => {
    expect(() => parseEnvironment({ ...valid, OSS_MASTER_KEY_B64: `${valid.OSS_MASTER_KEY_B64}\n` })).toThrow();
    expect(() => parseEnvironment({
      ...valid,
      UPLOAD_SESSION_KEY_B64: valid.UPLOAD_SESSION_KEY_B64.replace(/=+$/, ""),
    })).toThrow();
  });
});
