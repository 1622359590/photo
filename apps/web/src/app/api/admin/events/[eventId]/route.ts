import { deleteEvent, getEventById, updateEvent } from "@team-photo/db";
import { NextResponse } from "next/server";

import {
  eventInputSchema,
  duplicateSlugError,
  isFormRequest,
  readEventPayload,
  validationError,
} from "@/app/api/admin/events/route";
import { requireAdmin } from "@/server/auth/require-admin";
import { isStrictUuid } from "@/server/uuid";

type RouteContext = { params: Promise<{ eventId: string }> };

export async function GET(_request: Request, context: RouteContext): Promise<Response> {
  await requireAdmin();
  const { eventId } = await context.params;
  if (!isStrictUuid(eventId)) return NextResponse.json({ error: "活动不存在" }, { status: 404 });
  const event = await getEventById(eventId);
  return event
    ? NextResponse.json({ event })
    : NextResponse.json({ error: "活动不存在" }, { status: 404 });
}

export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  return update(request, context);
}

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return update(request, context);
}

export async function DELETE(_request: Request, context: RouteContext): Promise<Response> {
  await requireAdmin();
  const { eventId } = await context.params;
  if (!isStrictUuid(eventId)) return NextResponse.json({ error: "活动不存在" }, { status: 404 });
  return (await deleteEvent(eventId))
    ? new Response(null, { status: 204 })
    : NextResponse.json({ error: "活动不存在" }, { status: 404 });
}

async function update(request: Request, context: RouteContext): Promise<Response> {
  await requireAdmin();
  const { eventId } = await context.params;
  if (!isStrictUuid(eventId)) return NextResponse.json({ error: "活动不存在" }, { status: 404 });
  const payload = await readEventPayload(request);
  const parsed = eventInputSchema.safeParse(payload);
  if (!parsed.success) return validationError(parsed.error);

  let event;
  try {
    event = await updateEvent(eventId, parsed.data);
  } catch (error) {
    const response = duplicateSlugError(error);
    if (response) return response;
    throw error;
  }
  if (!event) return NextResponse.json({ error: "活动不存在" }, { status: 404 });
  if (isFormRequest(request)) {
    return NextResponse.redirect(new URL("/admin/events", request.url), 303);
  }
  return NextResponse.json({ event });
}
