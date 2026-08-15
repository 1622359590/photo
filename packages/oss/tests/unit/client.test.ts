import { describe, expect, it, vi } from "vitest";

import { testStorageConnection, type OssAdapter } from "../../src/client";

describe("storage connection test", () => {
  it("reads the temporary test object through the configured HTTPS access domain", async () => {
    let objectKey = "";
    const adapter = {
      put: vi.fn(async (key: string) => { objectKey = key; }),
      head: vi.fn(),
      get: vi.fn(),
      getToFile: vi.fn(),
      delete: vi.fn(),
      signPut: vi.fn(),
      signGet: vi.fn(),
    } satisfies OssAdapter;
    const fetchAccessDomain = vi.fn().mockResolvedValue(
      new Response("team-photo storage connection test", { status: 200 }),
    );

    await testStorageConnection(
      {
        region: "oss-cn-hangzhou",
        endpoint: "https://oss-cn-hangzhou.aliyuncs.com",
        bucket: "team-photo",
        publicDomain: "https://assets.example.test/base",
        accessKeyId: "LTAI-example",
        accessKeySecret: "secret",
      },
      () => adapter,
      fetchAccessDomain,
    );

    expect(adapter.get).not.toHaveBeenCalled();
    expect(fetchAccessDomain).toHaveBeenCalledWith(
      `https://assets.example.test/base/${objectKey}`,
      { cache: "no-store" },
    );
    expect(adapter.delete).toHaveBeenCalledWith(objectKey);
  });

  it("reports a mismatched access-domain body as a failed connection and still deletes", async () => {
    const adapter = {
      put: vi.fn(), head: vi.fn(), get: vi.fn(), getToFile: vi.fn(), delete: vi.fn(),
      signPut: vi.fn(), signGet: vi.fn(),
    } satisfies OssAdapter;
    await expect(testStorageConnection(
      {
        region: "oss-cn-hangzhou",
        endpoint: "https://oss-cn-hangzhou.aliyuncs.com",
        bucket: "team-photo",
        publicDomain: "https://assets.example.test",
        accessKeyId: "LTAI-example",
        accessKeySecret: "secret",
      },
      () => adapter,
      async () => new Response("wrong object", { status: 200 }),
    )).rejects.toThrow("access domain");
    expect(adapter.delete).toHaveBeenCalledTimes(1);
  });
});
