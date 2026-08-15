import { findUploadTokenHash, getEventById, saveUploadTokenHash } from "@team-photo/db";
import QRCode from "qrcode";

import { requireAdmin } from "@/server/auth/require-admin";
import { parseEnvironment } from "@/server/env";
import { createUploadLinkHandler } from "@/server/uploads/upload-link-handler";
import { rotateUploadToken } from "@/server/uploads/token";

const handler = createUploadLinkHandler({
  requireAdmin,
  getEventById,
  hasUploadToken: async (eventId) => Boolean(await findUploadTokenHash(eventId)),
  rotateUploadToken: (eventId) => rotateUploadToken(eventId, {
    rotate: saveUploadTokenHash,
    find: findUploadTokenHash,
  }),
  origin: () => parseEnvironment().APP_ORIGIN,
  toQrDataUrl: (value) => QRCode.toDataURL(value),
});

export const GET = handler.GET;
export const POST = handler.POST;
