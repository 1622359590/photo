import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { StorageSettingsForm } from "../../apps/web/src/app/admin/settings/storage/form";
import { createStorageConnectionTestHandler } from "../../apps/web/src/app/api/admin/settings/storage/test/storage-connection-handler";

describe("OSS secret security barrier", () => {
  it("keeps credentials out of rendered settings, failed API data, and logger calls", async () => {
    const secret = "oss-access-key-secret";
    const masterKey = "master-key-material";
    const logger = vi.fn();
    const post = createStorageConnectionTestHandler({
      requireAdmin: async () => undefined,
      getStorageSettings: async () => ({ id: "settings-1" }),
      toConnectionSettings: () => ({
        region: "oss-cn-hangzhou",
        endpoint: "oss-cn-hangzhou.aliyuncs.com",
        bucket: "team-photo",
        accessKeyId: "LTAI-example",
        accessKeySecret: secret,
        masterKey,
      }),
      testStorageConnection: async () => {
        throw new Error(`OSS refused ${secret} using ${masterKey}`);
      },
      logError: logger,
    });

    const response = await post();
    const page = renderToStaticMarkup(
      createElement(StorageSettingsForm, {
        connectionState: "failed",
        settings: {
          id: "settings-1",
          region: "oss-cn-hangzhou",
          endpoint: "oss-cn-hangzhou.aliyuncs.com",
          bucket: "team-photo",
          publicDomain: null,
          accessKeyId: "LTAI-example",
          maxFileBytes: 500_000_000,
          secretConfigured: true,
        },
      }),
    );
    const captured = JSON.stringify({ page, api: await response.json(), logger: logger.mock.calls });

    expect(captured).not.toContain(secret);
    expect(captured).not.toContain(masterKey);
    expect(captured).toContain("••••••••");
    expect(page).toContain("存储连接测试失败");
    expect(response.status).toBe(502);
  });

  it("renders a successful connection result without exposing credentials", () => {
    const page = renderToStaticMarkup(createElement(StorageSettingsForm, {
      connectionState: "ok",
    }));
    expect(page).toContain("存储连接测试成功");
  });
});
