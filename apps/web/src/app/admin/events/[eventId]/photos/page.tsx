import { getEventById, listEventPhotos } from "@team-photo/db";
import Link from "next/link";
import { notFound } from "next/navigation";

import { requireAdmin } from "@/server/auth/require-admin";

export default async function EventPhotosPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  await requireAdmin();
  const { eventId } = await params;
  const event = await getEventById(eventId);
  if (!event) notFound();
  const photos = await listEventPhotos(event.id);

  return (
    <main>
      <p><Link href={`/admin/events/${event.id}`}>返回活动</Link></p>
      <h1>{event.name} 的照片</h1>
      {photos.length === 0 ? <p>还没有照片。</p> : (
        <ul>
          {photos.map((photo) => (
            <li key={photo.id}>
              <article>
                <h2>{photo.originalName}</h2>
                <p>状态：{photo.status}</p>
                {photo.safeError ? <p>处理提示：{photo.safeError}</p> : null}
                <p><a href={`/api/admin/photos/${photo.id}/original`}>下载原片</a></p>
                {photo.status === "failed" ? (
                  <form action={`/api/admin/photos/${photo.id}/retry`} method="post">
                    <button type="submit">重新处理</button>
                  </form>
                ) : null}
                {photo.status === "published" || photo.status === "hidden" ? (
                  <form action={`/api/admin/photos/${photo.id}/visibility`} method="post">
                    <input type="hidden" name="visible" value={photo.status === "hidden" ? "true" : "false"} />
                    <button type="submit">{photo.status === "hidden" ? "显示" : "隐藏"}</button>
                  </form>
                ) : null}
              </article>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
