"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import type { PublicGalleryItem } from "./photo-wall";

type MotionPhase = "opening" | "closing";
type Rect = { left: number; top: number; width: number; height: number };

export function PhotoViewer({
  photos,
  activeId,
  sourceRect,
  origin,
  onNavigate,
  onClosed,
}: {
  photos: PublicGalleryItem[];
  activeId: string;
  sourceRect: DOMRect;
  origin: HTMLButtonElement;
  onNavigate(activeId: string): void;
  onClosed(): void;
}) {
  const activeIndex = Math.max(0, photos.findIndex((photo) => photo.id === activeId));
  const photo = photos[activeIndex]!;
  const previous = photos[(activeIndex - 1 + photos.length) % photos.length];
  const next = photos[(activeIndex + 1) % photos.length];
  const [phase, setPhase] = useState<MotionPhase>("opening");
  const [closeRect, setCloseRect] = useState<Rect | null>(null);
  const [reducedMotion] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const cloneRef = useRef<HTMLImageElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const pointerStart = useRef<number | null>(null);
  const targetRect = useMemo(() => containRect(photo.width, photo.height), [photo.height, photo.width]);
  const endRect = phase === "closing" ? closeRect ?? toRect(sourceRect) : targetRect;
  const duration = reducedMotion ? 120 : 360;

  useEffect(() => {
    closeButtonRef.current?.focus();
  }, []);

  useEffect(() => {
    const clone = cloneRef.current;
    if (!clone) return;
    const source = toRect(sourceRect);
    const start = phase === "closing" ? targetRect : source;
    const end = phase === "closing" ? closeRect ?? source : targetRect;
    const frames: Keyframe[] = reducedMotion
      ? [{ opacity: phase === "closing" ? 1 : 0 }, { opacity: phase === "closing" ? 0 : 1 }]
      : [rectFrame(start), rectFrame(end)];
    const animation = clone.animate(frames, {
      duration,
      easing: reducedMotion ? "linear" : "cubic-bezier(.2,.8,.2,1)",
      fill: "both",
    });
    if (phase === "closing") {
      void animation.finished.then(onClosed).catch(() => undefined);
    }
    return () => animation.cancel();
  }, [closeRect, duration, onClosed, phase, reducedMotion, sourceRect, targetRect]);

  const navigate = (direction: -1 | 1) => {
    const index = (activeIndex + direction + photos.length) % photos.length;
    onNavigate(photos[index]!.id);
  };

  const requestClose = () => {
    if (phase === "closing") return;
    setCloseRect(origin.isConnected ? toRect(origin.getBoundingClientRect()) : toRect(sourceRect));
    setPhase("closing");
  };

  return (
    <div
      ref={dialogRef}
      className="photo-viewer"
      role="dialog"
      aria-modal="true"
      aria-label="照片查看器"
      data-active-photo-id={photo.id}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          requestClose();
        } else if (event.key === "ArrowLeft") {
          event.preventDefault();
          navigate(-1);
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          navigate(1);
        } else if (event.key === "Tab") {
          trapFocus(event, dialogRef.current);
        }
      }}
      onPointerDown={(event) => {
        pointerStart.current = event.clientX;
      }}
      onPointerUp={(event) => {
        if (pointerStart.current === null) return;
        const delta = event.clientX - pointerStart.current;
        pointerStart.current = null;
        if (Math.abs(delta) >= 50) navigate(delta < 0 ? 1 : -1);
      }}
    >
      {previous && photos.length > 1 ? (
        <img
          className="viewer-neighbor viewer-neighbor--previous"
          data-viewer-neighbor
          src={previous.displayUrl}
          alt=""
          aria-hidden="true"
          style={targetRect}
        />
      ) : null}
      {next && photos.length > 1 ? (
        <img
          className="viewer-neighbor viewer-neighbor--next"
          data-viewer-neighbor
          src={next.displayUrl}
          alt=""
          aria-hidden="true"
          style={targetRect}
        />
      ) : null}
      <img
        ref={cloneRef}
        className="viewer-clone"
        data-viewer-clone
        data-phase={phase}
        data-motion={reducedMotion ? "opacity" : "rect"}
        data-duration={duration}
        data-source-left={sourceRect.left}
        data-source-top={sourceRect.top}
        data-source-width={sourceRect.width}
        data-source-height={sourceRect.height}
        data-target-left={endRect.left}
        data-target-top={endRect.top}
        data-target-width={endRect.width}
        data-target-height={endRect.height}
        src={photo.displayUrl}
        alt={`照片 ${activeIndex + 1}`}
        style={endRect}
      />
      <div className="viewer-toolbar">
        <span className="viewer-counter">
          {String(activeIndex + 1).padStart(2, "0")} / {String(photos.length).padStart(2, "0")}
        </span>
        <div className="viewer-actions">
          {photo.downloadUrl ? (
            <a className="viewer-action" href={photo.downloadUrl} download aria-label="下载照片">
              ↓
            </a>
          ) : null}
          <button
            ref={closeButtonRef}
            className="viewer-action"
            type="button"
            aria-label="关闭照片查看器"
            onClick={requestClose}
          >
            ×
          </button>
        </div>
      </div>
      {photos.length > 1 ? (
        <>
          <button
            className="viewer-nav viewer-nav--previous"
            type="button"
            aria-label="上一张照片"
            onClick={() => navigate(-1)}
          >
            ←
          </button>
          <button
            className="viewer-nav viewer-nav--next"
            type="button"
            aria-label="下一张照片"
            onClick={() => navigate(1)}
          >
            →
          </button>
        </>
      ) : null}
    </div>
  );
}

function containRect(width: number, height: number): Rect {
  const availableWidth = Math.max(1, window.innerWidth - 96);
  const availableHeight = Math.max(1, window.innerHeight - 128);
  const scale = Math.min(availableWidth / width, availableHeight / height);
  const renderedWidth = width * scale;
  const renderedHeight = height * scale;
  return {
    left: (window.innerWidth - renderedWidth) / 2,
    top: (window.innerHeight - renderedHeight) / 2,
    width: renderedWidth,
    height: renderedHeight,
  };
}

function rectFrame(rect: Rect): Keyframe {
  return {
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    opacity: 1,
  };
}

function toRect(rect: Rect): Rect {
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

function trapFocus(event: React.KeyboardEvent, container: HTMLElement | null): void {
  if (!container) return;
  const focusable = Array.from(
    container.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  );
  const first = focusable[0];
  const last = focusable.at(-1);
  if (!first || !last) return;
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}
