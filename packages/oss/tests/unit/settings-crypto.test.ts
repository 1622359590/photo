import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  decryptSecret,
  encryptSecret,
  masterKeyFromBase64,
  publicStorageSettings,
} from "../../src/settings-crypto";

const masterKey = Buffer.alloc(32, 7);

describe("encrypted OSS secrets", () => {
  it("round-trips an AES-256-GCM secret with a settings-bound AAD", () => {
    const settingsId = randomUUID();
    const secret = "oss-access-key-secret";

    const envelope = encryptSecret(secret, masterKey, settingsId);

    expect(decryptSecret(envelope, masterKey, settingsId)).toBe(secret);
  });

  it("uses a fresh ciphertext when encrypting the same secret twice", () => {
    const settingsId = randomUUID();

    expect(encryptSecret("same-secret", masterKey, settingsId)).not.toEqual(
      encryptSecret("same-secret", masterKey, settingsId),
    );
  });

  it("rejects a secret envelope bound to another settings ID", () => {
    const envelope = encryptSecret("oss-access-key-secret", masterKey, randomUUID());

    expect(() => decryptSecret(envelope, masterKey, randomUUID())).toThrow();
  });

  it("serializes public settings without the secret or ciphertext", () => {
    const secret = "oss-access-key-secret";
    const publicSettings = publicStorageSettings({
      id: randomUUID(),
      region: "oss-cn-hangzhou",
      endpoint: "oss-cn-hangzhou.aliyuncs.com",
      bucket: "team-photo",
      publicDomain: "images.example.test",
      accessKeyId: "LTAI-example",
      secretEnvelope: encryptSecret(secret, masterKey, randomUUID()),
      maxFileBytes: 500_000_000,
    });

    expect(JSON.stringify(publicSettings)).not.toContain(secret);
    expect(publicSettings.secretConfigured).toBe(true);
  });

  it("accepts only canonical Base64 for the master key", () => {
    const canonical = Buffer.alloc(32, 3).toString("base64");
    expect(masterKeyFromBase64(canonical)).toEqual(Buffer.alloc(32, 3));
    expect(() => masterKeyFromBase64(`${canonical} `)).toThrow("canonical Base64");
    expect(() => masterKeyFromBase64(canonical.replace(/=+$/, ""))).toThrow(
      "canonical Base64",
    );
  });
});
