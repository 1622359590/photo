import { getStorageSettings } from "@team-photo/db";
import { publicStorageSettings } from "@team-photo/oss";

import { requireAdmin } from "@/server/auth/require-admin";

export { StorageSettingsForm } from "./form";
import { StorageSettingsForm } from "./form";

export default async function StorageSettingsPage() {
  await requireAdmin();
  const stored = await getStorageSettings();
  return stored ? (
    <StorageSettingsForm settings={publicStorageSettings(stored)} />
  ) : (
    <StorageSettingsForm />
  );
}
