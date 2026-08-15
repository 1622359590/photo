import type { StorageConnectionSettings } from "@team-photo/oss";
import { NextResponse } from "next/server";

export type ConnectionTestDependencies<Settings extends { id: string }> = {
  requireAdmin(): Promise<unknown>;
  getStorageSettings(): Promise<Settings | null>;
  toConnectionSettings(settings: Settings): StorageConnectionSettings;
  testStorageConnection(settings: StorageConnectionSettings): Promise<void>;
  logError(message: string): void;
};

export function createStorageConnectionTestHandler<Settings extends { id: string }>(
  dependencies: ConnectionTestDependencies<Settings>,
): () => Promise<Response> {
  return async () => {
    await dependencies.requireAdmin();
    const settings = await dependencies.getStorageSettings();
    if (!settings) {
      return NextResponse.json({ error: "尚未配置对象存储" }, { status: 404 });
    }

    try {
      await dependencies.testStorageConnection(dependencies.toConnectionSettings(settings));
      return NextResponse.json({ ok: true });
    } catch {
      dependencies.logError("Storage connection test failed");
      return NextResponse.json({ error: "存储连接测试失败" }, { status: 502 });
    }
  };
}
