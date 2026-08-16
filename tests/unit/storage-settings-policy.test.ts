import { describe, expect, it } from "vitest";

import {
  parseStorageSettingsInput,
  validateStorageSettingsMutation,
} from "../../apps/web/src/server/storage-settings-policy";

const current = {
  region: "oss-cn-hangzhou",
  endpoint: "https://oss-cn-hangzhou.aliyuncs.com",
  bucket: "team-photo",
  accessKeyId: "LTAI-current",
};

describe("storage settings policy", () => {
  it("defaults the server-side file limit to 500 MB and accepts blank or HTTPS access domains", () => {
    expect(parseStorageSettingsInput({
      ...current,
      publicDomain: "",
      secret: "first-secret",
    })).toMatchObject({ publicDomain: "", maxFileBytes: 500_000_000 });
    expect(parseStorageSettingsInput({
      ...current,
      publicDomain: "https://assets.example.test/photos",
      secret: "first-secret",
    }).publicDomain).toBe("https://assets.example.test/photos");
  });

  it.each([
    "http://assets.example.test",
    "assets.example.test",
    "ftp://assets.example.test",
  ])("rejects a non-HTTPS access domain: %s", (publicDomain) => {
    expect(() => parseStorageSettingsInput({ ...current, publicDomain, secret: "secret" })).toThrow();
  });

  it("forbids storage-location and credential mutation after object-backed state exists", () => {
    for (const changed of [
      { region: "oss-cn-shanghai" },
      { endpoint: "https://oss-cn-shanghai.aliyuncs.com" },
      { bucket: "another-bucket" },
      { accessKeyId: "LTAI-next" },
      { secret: "rotated-secret" },
    ]) {
      expect(() => validateStorageSettingsMutation({
        current,
        next: { ...current, secret: "", ...changed },
        hasObjectState: true,
      })).toThrow("已签发上传或已有照片、清理任务");
    }
  });

  it("allows access-domain and maximum-size edits after object-backed state exists", () => {
    expect(() => validateStorageSettingsMutation({
      current,
      next: { ...current, publicDomain: "https://cdn.example.test", maxFileBytes: 400_000_000, secret: "" },
      hasObjectState: true,
    })).not.toThrow();
  });
});
