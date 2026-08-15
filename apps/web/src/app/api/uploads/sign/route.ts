import { issueSignedPut, isAllowedUploadType } from "@team-photo/oss";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";

import {
  createUploadReceipt,
  uploadSessionCookieName,
  uploadSessionKeyFromBase64,
  verifyUploadSession,
} from "@/server/uploads/token";

const signedPutInputSchema = z.object({
  fileName: z.string().trim().min(1).max(1_024),
  contentType: z.string().trim().min(1).max(255),
  sizeBytes: z.number().int().positive(),
});

export async function POST(request: Request): Promise<Response> {
  const session = await getUploadSession();
  if (!session) return NextResponse.json({ error: "上传会话已失效" }, { status: 401 });
  const parsed = signedPutInputSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ fieldErrors: parsed.error.flatten().fieldErrors }, { status: 400 });
  }
  const contentType = parsed.data.contentType.toLowerCase();
  if (!isAllowedUploadType(contentType, parsed.data.fileName)) {
    return NextResponse.json({ fieldErrors: { contentType: ["不支持的文件类型"] } }, { status: 400 });
  }
  try {
    const signed = await issueSignedPut({ ...parsed.data, contentType, eventId: session.eventId });
    const key = uploadSessionKeyFromBase64(requiredSessionKey());
    return NextResponse.json({
      ...signed,
      receipt: createUploadReceipt({ ...parsed.data, contentType, ...signed, eventId: session.eventId, key }),
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "上传授权失败" },
      { status: 400 },
    );
  }
}

export async function getUploadSession(): Promise<{ eventId: string } | null> {
  return verifyUploadSession({
    value: (await cookies()).get(uploadSessionCookieName)?.value,
    key: uploadSessionKeyFromBase64(requiredSessionKey()),
  });
}

function requiredSessionKey(): string {
  const value = process.env.UPLOAD_SESSION_KEY_B64;
  if (!value) throw new Error("UPLOAD_SESSION_KEY_B64 is required");
  return value;
}
