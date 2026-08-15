import React from "react";

import type { PublicStorageSettings } from "@team-photo/oss";

export function StorageSettingsForm({
  settings,
  connectionState,
}: {
  settings?: PublicStorageSettings;
  connectionState?: "ok" | "failed" | undefined;
}) {
  return (
    <main>
      <h1>对象存储设置</h1>
      {connectionState === "ok" ? <p role="status">存储连接测试成功</p> : null}
      {connectionState === "failed" ? <p role="alert">存储连接测试失败</p> : null}
      <form action="/api/admin/settings/storage" method="post">
        <p>
          <label>
            Region
            <input name="region" required defaultValue={settings?.region} />
          </label>
        </p>
        <p>
          <label>
            Endpoint
            <input name="endpoint" required defaultValue={settings?.endpoint} />
          </label>
        </p>
        <p>
          <label>
            Bucket
            <input name="bucket" required defaultValue={settings?.bucket} />
          </label>
        </p>
        <p>
          <label>
            访问域名（可选）
            <input name="publicDomain" defaultValue={settings?.publicDomain ?? ""} />
          </label>
        </p>
        <p>
          <label>
            AccessKey ID
            <input name="accessKeyId" required defaultValue={settings?.accessKeyId} />
          </label>
        </p>
        <p>
          <label>
            Secret
            <input
              name="secret"
              type="password"
              required={!settings?.secretConfigured}
              placeholder="••••••••"
              autoComplete="new-password"
            />
          </label>
        </p>
        <p>
          <label>
            单文件字节上限
            <input
              name="maxFileBytes"
              type="number"
              min="1"
              required
              defaultValue={settings?.maxFileBytes ?? 500_000_000}
            />
          </label>
        </p>
        <button type="submit">保存设置</button>
      </form>
      <form action="/api/admin/settings/storage/test" method="post">
        <button type="submit">测试连接</button>
      </form>
    </main>
  );
}
