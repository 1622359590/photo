import {
  countPublishedPhotos,
  getEventBySlug,
  listPublishedPhotos,
  listPublishedPhotosAfter,
} from "@team-photo/db";
import { NextResponse } from "next/server";

type RouteContext = { params: Promise<{ eventSlug: string }> };

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  const { eventSlug } = await context.params;
  const event = await getEventBySlug(eventSlug);
  if (!event) return notFound();
  const url = new URL(request.url);
  const cursor = url.searchParams.get("cursor");
  const after = url.searchParams.get("after");
  const limitValue = Number(url.searchParams.get("limit") ?? 60);
  if (!Number.isFinite(limitValue)) {
    return NextResponse.json({ error: "分页参数无效" }, { status: 400 });
  }
  try {
    const [page, photoCount] = await Promise.all([
      after
        ? listPublishedPhotosAfter(event.id, after, cursor, limitValue)
        : listPublishedPhotos(event.id, cursor, limitValue),
      countPublishedPhotos(event.id),
    ]);
    return NextResponse.json(
      {
        photos: page.photos.map((photo) => publicPhoto(photo.id, photo.width, photo.height, event.publicDownloads)),
        nextCursor: page.nextCursor,
        highWaterCursor: page.highWaterCursor,
        photoCount,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof Error && error.message === "Invalid cursor") {
      return NextResponse.json({ error: "分页游标无效" }, { status: 400 });
    }
    throw error;
  }
}

function publicPhoto(id: string, width: number, height: number, downloadable: boolean) {
  return {
    id,
    width,
    height,
    thumbnailUrl: `/api/public/photos/${id}/image?variant=thumbnail`,
    displayUrl: `/api/public/photos/${id}/image?variant=display`,
    downloadUrl: downloadable ? `/api/public/photos/${id}/download` : null,
  };
}

function notFound(): Response {
  return NextResponse.json({ error: "影集不存在" }, { status: 404 });
}
