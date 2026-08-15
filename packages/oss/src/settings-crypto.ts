import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export type SecretEnvelope = {
  nonce: string;
  ciphertext: string;
  authTag: string;
};

export type StorageSettingsWithSecret = {
  id: string;
  region: string;
  endpoint: string;
  bucket: string;
  publicDomain: string | null;
  accessKeyId: string;
  secretEnvelope: SecretEnvelope;
  maxFileBytes: number;
};

export type PublicStorageSettings = Omit<
  StorageSettingsWithSecret,
  "secretEnvelope"
> & {
  secretConfigured: boolean;
};

export function masterKeyFromBase64(encoded: string): Buffer {
  assertCanonicalBase64(encoded);
  const masterKey = Buffer.from(encoded, "base64");
  assertMasterKey(masterKey);
  return masterKey;
}

function assertCanonicalBase64(encoded: string): void {
  if (encoded.length === 0 || Buffer.from(encoded, "base64").toString("base64") !== encoded) {
    throw new Error("OSS master key must use canonical Base64");
  }
}

export function encryptSecret(
  secret: string,
  masterKey: Uint8Array,
  settingsId: string,
): SecretEnvelope {
  assertMasterKey(masterKey);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", masterKey, nonce);
  cipher.setAAD(Buffer.from(settingsId, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);

  return {
    nonce: nonce.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
  };
}

export function decryptSecret(
  envelope: SecretEnvelope,
  masterKey: Uint8Array,
  settingsId: string,
): string {
  assertMasterKey(masterKey);
  const decipher = createDecipheriv(
    "aes-256-gcm",
    masterKey,
    Buffer.from(envelope.nonce, "base64"),
  );
  decipher.setAAD(Buffer.from(settingsId, "utf8"));
  decipher.setAuthTag(Buffer.from(envelope.authTag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(envelope.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

export function publicStorageSettings(
  settings: StorageSettingsWithSecret,
): PublicStorageSettings {
  const { secretEnvelope: _secretEnvelope, ...publicSettings } = settings;
  return { ...publicSettings, secretConfigured: true };
}

function assertMasterKey(masterKey: Uint8Array): void {
  if (masterKey.byteLength !== 32) {
    throw new Error("OSS master key must decode to exactly 32 bytes");
  }
}
