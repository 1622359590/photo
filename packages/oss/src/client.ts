import { randomUUID } from "node:crypto";

import OSS from "ali-oss";

export type StorageConnectionSettings = {
  region: string;
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  accessKeySecret: string;
  publicDomain?: string | null;
};

export type SignedPutRequest = {
  objectKey: string;
  headers: Record<string, string>;
  expiresAt: Date;
};

export type SignedGetRequest = {
  objectKey: string;
  expiresAt: Date;
  responseContentDisposition?: string;
};

export type OssAdapter = {
  put(objectKey: string, body: string | Buffer): Promise<unknown>;
  head(objectKey: string): Promise<unknown>;
  get(objectKey: string): Promise<unknown>;
  getToFile(objectKey: string, destinationPath: string): Promise<unknown>;
  delete(objectKey: string): Promise<unknown>;
  signPut(request: SignedPutRequest): Promise<{ url: string }>;
  signGet(request: SignedGetRequest): Promise<{ url: string }>;
};

export function createOssAdapter(settings: StorageConnectionSettings): OssAdapter {
  const client = new OSS({
    region: settings.region,
    endpoint: settings.endpoint,
    bucket: settings.bucket,
    accessKeyId: settings.accessKeyId,
    accessKeySecret: settings.accessKeySecret,
    secure: true,
  });

  return {
    put: (objectKey, body) => client.put(objectKey, body),
    head: (objectKey) => client.head(objectKey),
    get: (objectKey) => client.get(objectKey),
    getToFile: (objectKey, destinationPath) => client.get(objectKey, destinationPath),
    delete: (objectKey) => client.delete(objectKey),
    async signPut({ objectKey, headers, expiresAt }) {
      const seconds = Math.max(1, Math.ceil((expiresAt.getTime() - Date.now()) / 1_000));
      return {
        url: client.signatureUrl(objectKey, {
          method: "PUT",
          expires: seconds,
          "Content-Type": headers["Content-Type"],
        }),
      };
    },
    async signGet({ objectKey, expiresAt, responseContentDisposition }) {
      const seconds = Math.max(1, Math.ceil((expiresAt.getTime() - Date.now()) / 1_000));
      return {
        url: client.signatureUrl(objectKey, {
          method: "GET",
          expires: seconds,
          response: responseContentDisposition
            ? { "content-disposition": responseContentDisposition }
            : undefined,
        }),
      };
    },
  };
}

export async function testStorageConnection(
  settings: StorageConnectionSettings,
  createAdapter: (settings: StorageConnectionSettings) => OssAdapter = createOssAdapter,
  fetchAccessDomain: typeof fetch = fetch,
): Promise<void> {
  const adapter = createAdapter(settings);
  const objectKey = `connection-tests/${randomUUID()}.txt`;
  const expected = "team-photo storage connection test";
  try {
    await adapter.put(objectKey, expected);
    await adapter.head(objectKey);
    if (settings.publicDomain) {
      const url = `${settings.publicDomain.replace(/\/$/, "")}/${objectKey}`;
      const response = await fetchAccessDomain(url, { cache: "no-store" });
      if (!response.ok || (await response.text()) !== expected) {
        throw new Error("OSS access domain did not return the test object");
      }
    } else {
      await adapter.get(objectKey);
    }
  } finally {
    await adapter.delete(objectKey);
  }
}
