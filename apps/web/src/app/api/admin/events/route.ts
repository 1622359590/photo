import { createEvent, listEvents, type EventInput } from "@team-photo/db";
import { NextResponse } from "next/server";
import { z } from "zod";

import { requireAdmin } from "@/server/auth/require-admin";

export const eventInputSchema = z.object({
  slug: z.string().trim().regex(/^[a-z0-9-]{3,64}$/),
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(4_000).default(""),
  eventDate: z.iso.date(),
  location: z.string().trim().max(200).default(""),
  desktopCoverKey: z.string().trim().max(1_024).default(""),
  mobileCoverKey: z.string().trim().max(1_024).default(""),
  logoKey: z.string().trim().max(1_024).default(""),
  themeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#111827"),
  acceptingUploads: z.boolean().default(true),
  publicDownloads: z.boolean().default(true),
});

export async function GET(): Promise<Response> {
  await requireAdmin();
  return NextResponse.json({ events: await listEvents() });
}

export async function POST(request: Request): Promise<Response> {
  await requireAdmin();
  const payload = await readEventPayload(request);
  const parsed = eventInputSchema.safeParse(payload);
  if (!parsed.success) return validationError(parsed.error);

  let event;
  try {
    event = await createEvent(parsed.data);
  } catch (error) {
    const response = duplicateSlugError(error);
    if (response) return response;
    throw error;
  }
  if (isFormRequest(request)) {
    return NextResponse.redirect(new URL("/admin/events", request.url), 303);
  }
  return NextResponse.json({ event }, { status: 201 });
}

export async function readEventPayload(request: Request): Promise<unknown> {
  if (!isFormRequest(request)) return request.json();
  const formData = await request.formData();
  return {
    ...Object.fromEntries(formData),
    acceptingUploads: formData.get("acceptingUploads") === "on",
    publicDownloads: formData.get("publicDownloads") === "on",
  };
}

export function isFormRequest(request: Request): boolean {
  return request.headers.get("content-type")?.includes("application/x-www-form-urlencoded") ?? false;
}

export function validationError(error: z.ZodError): NextResponse {
  return NextResponse.json({ fieldErrors: error.flatten().fieldErrors }, { status: 400 });
}

export function duplicateSlugError(error: unknown): NextResponse | null {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  ) {
    return NextResponse.json(
      { fieldErrors: { slug: ["活动 Slug 已存在"] } },
      { status: 409 },
    );
  }
  return null;
}

export type { EventInput };
