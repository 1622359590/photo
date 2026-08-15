import { isAllowedUploadType, issueSignedPut } from "@team-photo/oss";
import { NextResponse } from "next/server";
import { z } from "zod";

import { requireAdmin } from "@/server/auth/require-admin";

const signedPutInputSchema = z.object({
  eventId: z.string().uuid(),
  fileName: z.string().trim().min(1).max(1_024),
  contentType: z.string().trim().min(1).max(255),
  sizeBytes: z.number().int().positive(),
});

export async function POST(request: Request): Promise<Response> {
  await requireAdmin();
  const parsed = signedPutInputSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json(
      { fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }
  if (!isAllowedUploadType(parsed.data.contentType.toLowerCase(), parsed.data.fileName)) {
    return NextResponse.json(
      { fieldErrors: { contentType: ["不支持的文件类型"] } },
      { status: 400 },
    );
  }

  try {
    return NextResponse.json(await issueSignedPut(parsed.data));
  } catch (error) {
    const message = error instanceof Error ? error.message : "上传授权失败";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
