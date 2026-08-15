"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { layoutJustified } from "./justified-layout";
import { PhotoViewer } from "./photo-viewer";

export type PublicGalleryItem = {
  id: string;
  width: number;
  height: number;
  thumbnailUrl: string;
  displayUrl: string;
  downloadUrl: string | null;
};

type GalleryResponse = {
  photos: PublicGalleryItem[];
  nextCursor: string | null;
  photoCount: number;
};

type ViewerState = {
  activeId: string;
  sourceRect: DOMRect;
  origin: HTMLButtonElement;
};

export function PhotoWall({
  eventSlug,
  initialPhotos,
  initialCursor,
}: {
  eventSlug: string;
  initialPhotos: PublicGalleryItem[];
  initialCursor: string | null;
}) {
  const [photos, setPhotos] = useState(initialPhotos);
  const [nextCursor, setNextCursor] = useState(initialCursor);
  const [loading, setLoading] = useState(false);
  const [containerWidth, setContainerWidth] = useState(0);
  const [viewport, setViewport] = useState({ top: 0, bottom: 0 });
  const [viewer, setViewer] = useState<ViewerState | null>(null);
  const wallRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const gap = containerWidth < 768 ? 6 : 10;
  const targetHeight = containerWidth < 540 ? 150 : containerWidth < 1100 ? 220 : 260;
  const rows = useMemo(
    () => (containerWidth > 0 ? layoutJustified(photos, containerWidth, targetHeight, gap) : []),
    [containerWidth, gap, photos, targetHeight],
  );
  const totalHeight = rows.length > 0 ? rows.at(-1)!.top + rows.at(-1)!.height : 0;

  const measureViewport = useCallback(() => {
    const wall = wallRef.current;
    if (!wall) return;
    const rect = wall.getBoundingClientRect();
    setViewport({ top: Math.max(0, -rect.top), bottom: Math.max(0, window.innerHeight - rect.top) });
  }, []);

  useLayoutEffect(() => {
    const wall = wallRef.current;
    if (!wall) return;
    const measure = () => {
      setContainerWidth(wall.clientWidth);
      measureViewport();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(wall);
    window.addEventListener("scroll", measureViewport, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", measureViewport);
      window.removeEventListener("resize", measure);
    };
  }, [measureViewport, photos.length === 0]);

  useEffect(() => measureViewport(), [measureViewport, totalHeight]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loading) return;
    setLoading(true);
    try {
      const response = await fetch(
        `/api/public/events/${encodeURIComponent(eventSlug)}/photos?limit=60&cursor=${encodeURIComponent(nextCursor)}`,
        { cache: "no-store" },
      );
      if (!response.ok) return;
      const page = (await response.json()) as GalleryResponse;
      setPhotos((current) => appendUnseen(current, page.photos));
      setNextCursor(page.nextCursor);
    } finally {
      setLoading(false);
    }
  }, [eventSlug, loading, nextCursor]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !nextCursor) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { rootMargin: "800px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [loadMore, nextCursor, totalHeight]);

  useEffect(() => {
    const poll = async () => {
      if (document.visibilityState !== "visible") return;
      const response = await fetch(
        `/api/public/events/${encodeURIComponent(eventSlug)}/photos?limit=60`,
        { cache: "no-store" },
      );
      if (!response.ok) return;
      const page = (await response.json()) as GalleryResponse;
      setPhotos((current) => prependUnseen(current, page.photos));
    };
    const timer = window.setInterval(() => void poll(), 10_000);
    return () => window.clearInterval(timer);
  }, [eventSlug]);

  const visibleRows = useMemo(() => {
    if (rows.length === 0) return [];
    const firstVisible = rows.findIndex((row) => row.top + row.height >= viewport.top);
    const lastVisible = findLastIndex(rows, (row) => row.top <= viewport.bottom);
    const first = Math.max(0, (firstVisible < 0 ? 0 : firstVisible) - 2);
    const last = Math.min(rows.length - 1, (lastVisible < 0 ? 0 : lastVisible) + 2);
    return rows.slice(first, last + 1);
  }, [rows, viewport]);

  const closeViewer = useCallback(() => {
    const active = viewer;
    setViewer(null);
    window.requestAnimationFrame(() => {
      if (active?.origin.isConnected) {
        active.origin.focus();
        return;
      }
      const fallback = active
        ? document.querySelector<HTMLButtonElement>(`[data-photo-id="${CSS.escape(active.activeId)}"]`)
        : null;
      fallback?.focus();
    });
  }, [viewer]);

  if (photos.length === 0) {
    return <p className="gallery-empty">照片正在上传中</p>;
  }

  return (
    <>
      <section className="photo-wall-section" aria-label="活动照片">
        <div ref={wallRef} className="photo-wall" style={{ height: totalHeight }}>
          {visibleRows.map((row) => (
            <div
              key={`${row.top}-${row.items[0]?.id ?? "row"}`}
              className="gallery-row"
              data-gallery-row
              data-complete={String(row.complete)}
              style={{ top: row.top, width: containerWidth, height: row.height, columnGap: gap }}
            >
              {row.items.map((photo) => (
                <button
                  key={photo.id}
                  className="gallery-photo"
                  type="button"
                  data-photo-id={photo.id}
                  aria-label={`打开照片 ${photos.findIndex((candidate) => candidate.id === photo.id) + 1}`}
                  style={{ width: photo.width, height: photo.height }}
                  onClick={(event) => {
                    const origin = event.currentTarget;
                    setViewer({
                      activeId: photo.id,
                      sourceRect: origin.getBoundingClientRect(),
                      origin,
                    });
                  }}
                >
                  <img
                    src={photo.thumbnailUrl}
                    alt=""
                    width={photo.intrinsicWidth}
                    height={photo.intrinsicHeight}
                    draggable={false}
                  />
                </button>
              ))}
            </div>
          ))}
          <div ref={sentinelRef} className="gallery-sentinel" aria-hidden="true" />
        </div>
      </section>
      {viewer ? (
        <PhotoViewer
          photos={photos}
          activeId={viewer.activeId}
          sourceRect={viewer.sourceRect}
          origin={viewer.origin}
          onNavigate={(activeId) => setViewer((current) => (current ? { ...current, activeId } : null))}
          onClosed={closeViewer}
        />
      ) : null}
    </>
  );
}

function appendUnseen(current: PublicGalleryItem[], incoming: PublicGalleryItem[]) {
  const seen = new Set(current.map((photo) => photo.id));
  return [...current, ...incoming.filter((photo) => !seen.has(photo.id))];
}

function prependUnseen(current: PublicGalleryItem[], incoming: PublicGalleryItem[]) {
  const seen = new Set(current.map((photo) => photo.id));
  const newPhotos = incoming.filter((photo) => !seen.has(photo.id));
  return newPhotos.length > 0 ? [...newPhotos, ...current] : current;
}

function findLastIndex<T>(values: readonly T[], predicate: (value: T) => boolean): number {
  for (let index = values.length - 1; index >= 0; index -= 1) {
    if (predicate(values[index]!)) return index;
  }
  return -1;
}
