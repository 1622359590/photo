import { NextResponse } from "next/server";

import { createUploadUrls } from "./token";
import { isStrictUuid } from "../uuid";

type RouteContext = { params: Promise<{ eventId: string }> };

export function createUploadLinkHandler(dependencies: {
  requireAdmin(): Promise<unknown>;
  getEventById(eventId: string): Promise<{ id: string; slug: string } | null>;
  hasUploadToken(eventId: string): Promise<boolean>;
  rotateUploadToken(eventId: string): Promise<string>;
  origin(): string;
  toQrDataUrl(value: string): Promise<string>;
}): {
  GET(request: Request, context: RouteContext): Promise<Response>;
  POST(request: Request, context: RouteContext): Promise<Response>;
} {
  async function event(context: RouteContext) {
    await dependencies.requireAdmin();
    const { eventId } = await context.params;
    if (!isStrictUuid(eventId)) return null;
    return dependencies.getEventById(eventId);
  }

  return {
    async GET(_request, context) {
      const storedEvent = await event(context);
      if (!storedEvent) return NextResponse.json({ error: "活动不存在" }, { status: 404 });
      const publicUrl = createUploadUrls({
        origin: dependencies.origin(),
        eventSlug: storedEvent.slug,
        token: "unused",
      }).publicUrl;
      return NextResponse.json({
        configured: await dependencies.hasUploadToken(storedEvent.id),
        publicUrl,
        publicQrCode: await dependencies.toQrDataUrl(publicUrl),
      });
    },
    async POST(request, context) {
      const storedEvent = await event(context);
      if (!storedEvent) return NextResponse.json({ error: "活动不存在" }, { status: 404 });
      const configured = await dependencies.hasUploadToken(storedEvent.id);
      if (configured) {
        const payload = await request.json().catch(() => null) as { confirmRotation?: unknown } | null;
        if (payload?.confirmRotation !== true) {
          return NextResponse.json(
            { error: "现有上传二维码必须确认后才能轮换" },
            { status: 409 },
          );
        }
      }
      const token = await dependencies.rotateUploadToken(storedEvent.id);
      const urls = createUploadUrls({
        origin: dependencies.origin(),
        eventSlug: storedEvent.slug,
        token,
      });
      return NextResponse.json({
        configured: true,
        ...urls,
        publicQrCode: await dependencies.toQrDataUrl(urls.publicUrl),
        uploadQrCode: await dependencies.toQrDataUrl(urls.uploadUrl),
      });
    },
  };
}
