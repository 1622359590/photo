import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export function uploadSessionCookieName(eventSlug: string): string {
  if (!/^[a-z0-9-]{3,64}$/.test(eventSlug)) throw new Error("Invalid event slug");
  return `team_photo_upload_session_${eventSlug}`;
}
const uploadSessionLifetimeMilliseconds = 30 * 60 * 1_000;

export type UploadTokenStore = {
  rotate(eventId: string, tokenHash: string): Promise<void>;
  find(eventId: string): Promise<{ eventId: string; tokenHash: string } | null>;
};

export function hashUploadToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function rotateUploadToken(
  eventId: string,
  store: UploadTokenStore,
): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await store.rotate(eventId, hashUploadToken(token));
  return token;
}

export async function verifyUploadToken(
  eventId: string,
  token: string,
  store: UploadTokenStore,
): Promise<boolean> {
  const stored = await store.find(eventId);
  if (!stored) return false;
  const expected = Buffer.from(stored.tokenHash, "hex");
  const actual = Buffer.from(hashUploadToken(token), "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function createUploadUrls(input: {
  origin: string;
  eventSlug: string;
  token: string;
}): { publicUrl: string; uploadUrl: string } {
  const origin = input.origin.replace(/\/$/, "");
  return {
    publicUrl: `${origin}/a/${encodeURIComponent(input.eventSlug)}`,
    uploadUrl: `${origin}/u/${encodeURIComponent(input.eventSlug)}#token=${encodeURIComponent(input.token)}`,
  };
}

export function uploadSessionKeyFromBase64(value: string): Buffer {
  if (value.length === 0 || Buffer.from(value, "base64").toString("base64") !== value) {
    throw new Error("UPLOAD_SESSION_KEY_B64 必须使用 canonical Base64");
  }
  const key = Buffer.from(value, "base64");
  if (key.length !== 32) throw new Error("UPLOAD_SESSION_KEY_B64 必须解码为 32 字节");
  return key;
}

export function createUploadSession(input: {
  eventId: string;
  key: Buffer;
  now?: Date;
}): { value: string; expiresAt: Date } {
  const expiresAt = new Date((input.now ?? new Date()).getTime() + uploadSessionLifetimeMilliseconds);
  const payload = Buffer.from(JSON.stringify({ eventId: input.eventId, exp: expiresAt.getTime() })).toString(
    "base64url",
  );
  return { value: `${payload}.${sign(payload, input.key)}`, expiresAt };
}

export function verifyUploadSession(input: {
  value: string | undefined;
  key: Buffer;
  now?: Date;
}): { eventId: string } | null {
  if (!input.value) return null;
  const [payload, signature, extra] = input.value.split(".");
  if (!payload || !signature || extra) return null;
  const expected = sign(payload, input.key);
  const signatureBytes = Buffer.from(signature, "base64url");
  const expectedBytes = Buffer.from(expected, "base64url");
  if (signatureBytes.length !== expectedBytes.length || !timingSafeEqual(signatureBytes, expectedBytes)) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("eventId" in parsed) ||
      !("exp" in parsed) ||
      typeof parsed.eventId !== "string" ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= (input.now ?? new Date()).getTime()
    ) {
      return null;
    }
    return { eventId: parsed.eventId };
  } catch {
    return null;
  }
}

export function uploadSessionCookieOptions(expiresAt: Date) {
  return {
    httpOnly: true,
    secure: true,
    sameSite: "lax" as const,
    path: "/",
    expires: expiresAt,
  };
}

export function createUploadReceipt(input: {
  eventId: string;
  objectKey: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  expiresAt: string;
  key: Buffer;
}): string {
  return sign(
    JSON.stringify({
      eventId: input.eventId,
      objectKey: input.objectKey,
      fileName: input.fileName,
      contentType: input.contentType,
      sizeBytes: input.sizeBytes,
      expiresAt: input.expiresAt,
    }),
    input.key,
  );
}

export function verifyUploadReceipt(input: {
  receipt: string;
  eventId: string;
  objectKey: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  expiresAt: string;
  key: Buffer;
}): boolean {
  const expected = createUploadReceipt(input);
  const actualBytes = Buffer.from(input.receipt, "base64url");
  const expectedBytes = Buffer.from(expected, "base64url");
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes);
}

function sign(value: string, key: Buffer): string {
  return createHmac("sha256", key).update(value).digest("base64url");
}
