import { getEventBySlug } from "@team-photo/db";
import { notFound } from "next/navigation";

import { UploadQueue } from "@/components/upload/upload-queue";

export default async function EventUploadPage({
  params,
}: {
  params: Promise<{ eventSlug: string }>;
}) {
  const { eventSlug } = await params;
  const event = await getEventBySlug(eventSlug);
  if (!event) notFound();
  return <UploadQueue eventSlug={event.slug} acceptingUploads={event.acceptingUploads} />;
}
