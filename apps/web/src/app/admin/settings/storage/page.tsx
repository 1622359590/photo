import { getStorageSettings } from "@team-photo/db";
import { publicStorageSettings } from "@team-photo/oss";

import { requireAdmin } from "@/server/auth/require-admin";

export { StorageSettingsForm } from "./form";
import { StorageSettingsForm } from "./form";

export default async function StorageSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ connection?: string }>;
}) {
  await requireAdmin();
  const [stored, query] = await Promise.all([getStorageSettings(), searchParams]);
  const connectionState = query.connection === "ok" || query.connection === "failed"
    ? query.connection
    : undefined;
  return stored ? (
    <StorageSettingsForm settings={publicStorageSettings(stored)} connectionState={connectionState} />
  ) : (
    <StorageSettingsForm connectionState={connectionState} />
  );
}
