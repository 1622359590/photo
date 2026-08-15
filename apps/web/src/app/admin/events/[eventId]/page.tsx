import { getEventById } from "@team-photo/db";
import Link from "next/link";
import { notFound } from "next/navigation";

import { EventForm } from "@/app/admin/events/new/page";
import { UploadLinkCards } from "@/components/upload/upload-queue";
import { DeleteEventButton } from "@/components/admin/delete-event-button";
import { requireAdmin } from "@/server/auth/require-admin";

export default async function EditEventPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  await requireAdmin();
  const { eventId } = await params;
  const event = await getEventById(eventId);
  if (!event) notFound();

  return (
    <main>
      <h1>编辑活动</h1>
      <EventForm
        action={`/api/admin/events/${event.id}`}
        submitLabel="保存活动"
        defaults={event}
      />
      <UploadLinkCards eventId={event.id} />
      <p><Link href={`/admin/events/${event.id}/photos`}>管理照片</Link></p>
      <DeleteEventButton eventId={event.id} eventName={event.name} />
    </main>
  );
}
