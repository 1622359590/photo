import { NextResponse } from "next/server";
import { z } from "zod";

import { createUploadReceipt } from "./token";

const signedPutInputSchema = z.object({
  eventSlug: z.string().trim().regex(/^[a-z0-9-]{3,64}$/),
  fileName: z.string().trim().min(1).max(1_024),
  contentType: z.string().trim().min(1).max(255),
  sizeBytes: z.number().int().positive(),
});

export function createUploadSignHandler(dependencies: {
  getUploadSession(eventSlug: string): Promise<{ eventId: string } | null>;
  getEventBySlug(eventSlug: string): Promise<{ id: string; acceptingUploads: boolean } | null>;
  issueSignedPut(input: {
    eventId: string;
    fileName: string;
    contentType: string;
    sizeBytes: number;
  }): Promise<{
    objectKey: string;
    url: string;
    headers: Record<string, string>;
    expiresAt: string;
  }>;
  sessionKey(): Buffer;
  isAllowedUploadType(contentType: string, fileName: string): boolean;
}): (request: Request) => Promise<Response> {
  return async (request) => {
    const parsed = signedPutInputSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ fieldErrors: parsed.error.flatten().fieldErrors }, { status: 400 });
    }
    const [session, event] = await Promise.all([
      dependencies.getUploadSession(parsed.data.eventSlug),
      dependencies.getEventBySlug(parsed.data.eventSlug),
    ]);
    if (!session) return NextResponse.json({ error: "上传会话已失效" }, { status: 401 });
    if (!event || event.id !== session.eventId) {
      return NextResponse.json({ error: "上传会话与活动不匹配" }, { status: 403 });
    }
    const contentType = parsed.data.contentType.toLowerCase();
    if (!dependencies.isAllowedUploadType(contentType, parsed.data.fileName)) {
      return NextResponse.json({ fieldErrors: { contentType: ["不支持的文件类型"] } }, { status: 400 });
    }
    try {
      const input = { ...parsed.data, contentType, eventId: event.id };
      const signed = await dependencies.issueSignedPut(input);
      return NextResponse.json({
        ...signed,
        receipt: createUploadReceipt({ ...input, ...signed, key: dependencies.sessionKey() }),
      });
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "上传授权失败" },
        { status: 400 },
      );
    }
  };
}
