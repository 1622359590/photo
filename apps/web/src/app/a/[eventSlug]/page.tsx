import {
  countPublishedPhotos,
  getEventBySlug,
  getStorageSettings,
  listPublishedPhotos,
} from "@team-photo/db";
import { createOssAdapter, decryptSecret, masterKeyFromBase64 } from "@team-photo/oss";
import { notFound } from "next/navigation";
import type { CSSProperties } from "react";

import { PhotoWall, type PublicGalleryItem } from "@/components/gallery/photo-wall";
import { resolveCoverKeys } from "@/server/cover-assets";

export const dynamic = "force-dynamic";

export default async function PublicAlbumPage({
  params,
}: {
  params: Promise<{ eventSlug: string }>;
}) {
  const { eventSlug } = await params;
  const event = await getEventBySlug(eventSlug);
  if (!event) notFound();
  const [initialPage, photoCount, storage] = await Promise.all([
    listPublishedPhotos(event.id, null, 60),
    countPublishedPhotos(event.id),
    getStorageSettings(),
  ]);
  const publicDomain = storage?.publicDomain ?? null;
  const coverKeys = resolveCoverKeys(event.desktopCoverKey, event.mobileCoverKey);
  let desktopCoverUrl = publicAssetUrl(publicDomain, coverKeys.desktop);
  let mobileCoverUrl = publicAssetUrl(publicDomain, coverKeys.mobile);
  let logoUrl = publicAssetUrl(publicDomain, event.logoKey);
  if (storage && !publicDomain) {
    const adapter = createOssAdapter({
      region: storage.region,
      endpoint: storage.endpoint,
      bucket: storage.bucket,
      accessKeyId: storage.accessKeyId,
      accessKeySecret: decryptSecret(
        storage.secretEnvelope,
        masterKeyFromBase64(requiredMasterKey()),
        storage.id,
      ),
    });
    const sign = async (objectKey: string) =>
      objectKey
        ? (
            await adapter.signGet({
              objectKey,
              expiresAt: new Date(Date.now() + 600_000),
            })
          ).url
        : "";
    [desktopCoverUrl, mobileCoverUrl, logoUrl] = await Promise.all([
      sign(coverKeys.desktop),
      sign(coverKeys.mobile),
      sign(event.logoKey),
    ]);
  }
  const photos: PublicGalleryItem[] = initialPage.photos.map((photo) => ({
    id: photo.id,
    width: photo.width,
    height: photo.height,
    thumbnailUrl: `/api/public/photos/${photo.id}/image?variant=thumbnail`,
    displayUrl: `/api/public/photos/${photo.id}/image?variant=display`,
    downloadUrl: event.publicDownloads ? `/api/public/photos/${photo.id}/download` : null,
  }));
  const albumStyle = { "--album-theme": event.themeColor } as CSSProperties;

  return (
    <main className="public-album" style={albumStyle}>
      <section
        className="album-cover"
        data-testid="album-cover"
        data-desktop-cover-key={event.desktopCoverKey}
        data-mobile-cover-key={event.mobileCoverKey}
      >
        <picture className="album-cover__picture" aria-hidden="true">
          {mobileCoverUrl ? (
            <source
              media="(max-width: 767px)"
              srcSet={mobileCoverUrl}
            />
          ) : null}
          {desktopCoverUrl ? (
            <img src={desktopCoverUrl} alt="" />
          ) : null}
        </picture>
        <div className="album-cover__veil" />
        <div className="album-cover__content">
          {event.logoKey && logoUrl ? (
            <img
              className="album-cover__logo"
              src={logoUrl}
              alt=""
            />
          ) : null}
          <p className="album-cover__eyebrow">LIVE PHOTO ALBUM</p>
          <h1>{event.name}</h1>
          <p className="album-cover__meta">
            {formatEventDate(event.eventDate)} · {event.location} · {photoCount} 张照片
          </p>
          {event.description ? <p className="album-cover__description">{event.description}</p> : null}
        </div>
      </section>
      <PhotoWall
        eventSlug={event.slug}
        initialPhotos={photos}
        initialCursor={initialPage.nextCursor}
        initialPublicationCursor={initialPage.highWaterCursor}
      />
    </main>
  );
}

function publicAssetUrl(publicDomain: string | null, objectKey: string): string {
  if (!publicDomain || !objectKey) return "";
  const encodedKey = objectKey.split("/").map(encodeURIComponent).join("/");
  return `${publicDomain.replace(/\/$/, "")}/${encodedKey}`;
}

function formatEventDate(value: string): string {
  const [year, month, day] = value.split("-").map(Number);
  return `${year}年${month}月${day}日`;
}

function requiredMasterKey(): string {
  const encoded = process.env.OSS_MASTER_KEY_B64;
  if (!encoded) throw new Error("OSS_MASTER_KEY_B64 is required");
  return encoded;
}
