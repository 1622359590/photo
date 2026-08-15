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
  originId: string;
  sourceRect: DOMRect;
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
  const [mobileGap, setMobileGap] = useState(false);
  const wallRef = useRef<HTMLDivElement>(null);
  const wallSectionRef = useRef<HTMLElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const photosRef = useRef(photos);
  const rowsRef = useRef<ReturnType<typeof layoutJustified>>([]);
  const pollingRef = useRef(false);
  const viewerGenerationRef = useRef(0);
  const gap = mobileGap ? 6 : 10;
  const targetHeight = containerWidth < 540 ? 150 : containerWidth < 1100 ? 220 : 260;
  const rows = useMemo(
    () => (containerWidth > 0 ? layoutJustified(photos, containerWidth, targetHeight, gap) : []),
    [containerWidth, gap, photos, targetHeight],
  );
  const totalHeight = rows.length > 0 ? rows.at(-1)!.top + rows.at(-1)!.height : 0;
  photosRef.current = photos;
  rowsRef.current = rows;

  useEffect(() => {
    const query = window.matchMedia("(max-width: 767px)");
    const update = () => setMobileGap(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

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
      if (document.visibilityState !== "visible" || pollingRef.current) return;
      pollingRef.current = true;
      try {
        const known = new Set(photosRef.current.map((photo) => photo.id));
        const incoming: PublicGalleryItem[] = [];
        let cursor: string | null = null;
        let overlap = false;
        do {
          const query = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
          const response = await fetch(
            `/api/public/events/${encodeURIComponent(eventSlug)}/photos?limit=60${query}`,
            { cache: "no-store" },
          );
          if (!response.ok) return;
          const page = (await response.json()) as GalleryResponse;
          for (const photo of page.photos) {
            if (known.has(photo.id)) {
              overlap = true;
              break;
            }
            known.add(photo.id);
            incoming.push(photo);
          }
          cursor = page.nextCursor;
        } while (!overlap && cursor);
        if (incoming.length > 0) {
          setPhotos((current) => {
            const updated = prependUnseen(current, incoming);
            photosRef.current = updated;
            return updated;
          });
        }
      } finally {
        pollingRef.current = false;
      }
    };
    const timer = window.setInterval(() => void poll(), 10_000);
    const resume = () => void poll();
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [eventSlug]);

  const visibleRows = useMemo(() => {
    if (rows.length === 0) return [];
    const firstVisible = rows.findIndex((row) => row.top + row.height >= viewport.top);
    const lastVisible = findLastIndex(rows, (row) => row.top <= viewport.bottom);
    const first = Math.max(0, (firstVisible < 0 ? 0 : firstVisible) - 2);
    const last = Math.min(rows.length - 1, (lastVisible < 0 ? 0 : lastVisible) + 2);
    return rows.slice(first, last + 1).map((row, offset) => ({ row, index: first + offset }));
  }, [rows, viewport]);

  const resolvePhotoRect = useCallback((photoId: string): DOMRect | null => {
    return document
      .querySelector<HTMLElement>(`[data-photo-id="${CSS.escape(photoId)}"]`)
      ?.getBoundingClientRect() ?? null;
  }, []);

  const openViewer = useCallback((photoId: string, sourceRect: DOMRect) => {
    viewerGenerationRef.current += 1;
    setViewer({ activeId: photoId, originId: photoId, sourceRect });
  }, []);

  const closeViewer = useCallback(async (originId: string) => {
    const restorationGeneration = ++viewerGenerationRef.current;
    const isCurrent = () => viewerGenerationRef.current === restorationGeneration;
    setViewer(null);
    const eligible = await fetch(
      `/api/public/photos/${encodeURIComponent(originId)}/image?variant=thumbnail`,
      { method: "HEAD", cache: "no-store" },
    ).then((response) => response.ok).catch(() => false);
    if (!isCurrent()) return;
    const originIndex = photosRef.current.findIndex((photo) => photo.id === originId);
    if (eligible && originIndex >= 0) {
      const row = rowsRef.current.find((candidate) =>
        candidate.items.some((item) => item.id === originId),
      );
      if (row && wallRef.current) {
        if (!isCurrent()) return;
        const wallTop = wallRef.current.getBoundingClientRect().top + window.scrollY;
        window.scrollTo({ top: Math.max(0, wallTop + row.top - window.innerHeight / 3) });
      }
      for (let frame = 0; frame < 3; frame += 1) {
        await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
        if (!isCurrent()) return;
      }
      const origin = document.querySelector<HTMLButtonElement>(
        `[data-photo-id="${CSS.escape(originId)}"]`,
      );
      if (origin) {
        origin.focus();
        return;
      }
    }
    if (isCurrent()) wallSectionRef.current?.focus();
  }, []);

  if (photos.length === 0) {
    return <p className="gallery-empty">照片正在上传中</p>;
  }

  return (
    <>
      <section
        ref={wallSectionRef}
        className="photo-wall-section"
        aria-label="活动照片"
        tabIndex={-1}
        data-gallery-focus-fallback
        data-gallery-gap={gap}
        data-loaded-photo-count={photos.length}
      >
        <div ref={wallRef} className="photo-wall" style={{ height: totalHeight }}>
          {visibleRows.map(({ row, index }) => (
            <div
              key={`${row.top}-${row.items[0]?.id ?? "row"}`}
              className="gallery-row"
              data-gallery-row
              data-row-index={index}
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
                  onClick={(event) => openViewer(photo.id, event.currentTarget.getBoundingClientRect())}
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
          originId={viewer.originId}
          sourceRect={viewer.sourceRect}
          getOriginRect={resolvePhotoRect}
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
