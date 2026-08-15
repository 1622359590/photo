import { getEventBySlug } from "@team-photo/db";
import { issueSignedPut, isAllowedUploadType } from "@team-photo/oss";
import { cookies } from "next/headers";

import { createUploadSignHandler } from "@/server/uploads/sign-handler";
import {
  uploadSessionCookieName,
  uploadSessionKeyFromBase64,
  verifyUploadSession,
} from "@/server/uploads/token";

export const POST = createUploadSignHandler({
  getUploadSession,
  getEventBySlug,
  issueSignedPut,
  isAllowedUploadType,
  sessionKey: () => uploadSessionKeyFromBase64(requiredSessionKey()),
});

export async function getUploadSession(eventSlug: string): Promise<{ eventId: string } | null> {
  return verifyUploadSession({
    value: (await cookies()).get(uploadSessionCookieName(eventSlug))?.value,
    key: uploadSessionKeyFromBase64(requiredSessionKey()),
  });
}

function requiredSessionKey(): string {
  const value = process.env.UPLOAD_SESSION_KEY_B64;
  if (!value) throw new Error("UPLOAD_SESSION_KEY_B64 is required");
  return value;
}
