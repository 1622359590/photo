"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { PublicGalleryItem } from "./photo-wall";

type MotionPhase = "opening" | "open" | "closing";
type Rect = { left: number; top: number; width: number; height: number };

export function PhotoViewer({
  photos,
  activeId,
  originId,
  sourceRect,
  getOriginRect,
  onNavigate,
  onClosed,
}: {
  photos: PublicGalleryItem[];
  activeId: string;
  originId: string;
  sourceRect: DOMRect;
  getOriginRect(photoId: string): DOMRect | null;
  onNavigate(activeId: string): void;
  onClosed(originId: string): void;
}) {
  const activeIndex = Math.max(0, photos.findIndex((photo) => photo.id === activeId));
  const photo = photos[activeIndex]!;
  const previous = photos[(activeIndex - 1 + photos.length) % photos.length];
  const next = photos[(activeIndex + 1) % photos.length];
  const source = useMemo(() => toRect(sourceRect), [sourceRect]);
  const [phase, setPhase] = useState<MotionPhase>("opening");
  const [closeMotion, setCloseMotion] = useState<{ from: Rect; to: Rect } | null>(null);
  const [viewport, setViewport] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  const [reducedMotion] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const cloneRef = useRef<HTMLImageElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const pointerStart = useRef<number | null>(null);
  const animationRef = useRef<Animation | null>(null);
  const animationGenerationRef = useRef(0);
  const closedRef = useRef(false);
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;
  const targetRect = useMemo(
    () => containRect(photo.width, photo.height, viewport.width, viewport.height),
    [photo.height, photo.width, viewport.height, viewport.width],
  );
  const duration = reducedMotion ? 120 : 360;
  const renderedRect = reducedMotion
    ? targetRect
    : phase === "opening"
      ? source
      : phase === "closing"
        ? closeMotion?.from ?? targetRect
        : targetRect;

  useEffect(() => {
    closeButtonRef.current?.focus();
  }, []);

  useEffect(() => {
    const updateViewport = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", updateViewport);
    window.addEventListener("orientationchange", updateViewport);
    return () => {
      window.removeEventListener("resize", updateViewport);
      window.removeEventListener("orientationchange", updateViewport);
    };
  }, []);

  useLayoutEffect(() => {
    const clone = cloneRef.current;
    if (!clone || phase !== "opening") return;
    const previousAnimation = animationRef.current;
    const start = reducedMotion ? targetRect : toRect(clone.getBoundingClientRect());
    const startOpacity = previousAnimation
      ? Number.parseFloat(getComputedStyle(clone).opacity)
      : 0;
    previousAnimation?.cancel();
    const generation = ++animationGenerationRef.current;
    const frames: Keyframe[] = reducedMotion
      ? [{ opacity: startOpacity }, { opacity: 1 }]
      : [rectFrame(start), rectFrame(targetRect)];
    const animation = clone.animate(frames, {
      duration,
      easing: reducedMotion ? "linear" : "cubic-bezier(.2,.8,.2,1)",
      fill: "both",
    });
    animationRef.current = animation;
    void animation.finished
      .then(() => {
        if (!closedRef.current && animationGenerationRef.current === generation) {
          animation.cancel();
          if (animationRef.current === animation) animationRef.current = null;
          setPhase((current) => current === "opening" ? "open" : current);
        }
      })
      .catch(() => undefined);
  }, [duration, phase, reducedMotion, targetRect]);

  useEffect(() => () => {
    animationGenerationRef.current += 1;
    const animation = animationRef.current;
    animation?.cancel();
    if (animationRef.current === animation) animationRef.current = null;
  }, []);

  useLayoutEffect(() => {
    if (phase !== "closing" || !closeMotion || !cloneRef.current) return;
    const frames: Keyframe[] = reducedMotion
      ? [{ opacity: 1 }, { opacity: 0 }]
      : [rectFrame(closeMotion.from), rectFrame(closeMotion.to)];
    const animation = cloneRef.current.animate(frames, {
      duration,
      easing: reducedMotion ? "linear" : "cubic-bezier(.2,.8,.2,1)",
      fill: "both",
    });
    animationGenerationRef.current += 1;
    animationRef.current = animation;
    void animation.finished
      .then(() => {
        if (!closedRef.current) {
          closedRef.current = true;
          onClosedRef.current(originId);
        }
      })
      .catch(() => undefined);
    return () => animation.cancel();
  }, [closeMotion, duration, originId, phase, reducedMotion]);

  const navigate = (direction: -1 | 1) => {
    if (phase === "closing") return;
    const index = (activeIndex + direction + photos.length) % photos.length;
    onNavigate(photos[index]!.id);
  };

  const requestClose = useCallback(() => {
    if (phase === "closing") return;
    const clone = cloneRef.current;
    const current = reducedMotion
      ? targetRect
      : clone
        ? toRect(clone.getBoundingClientRect())
        : targetRect;
    const currentOrigin = getOriginRect(originId);
    const destination = reducedMotion
      ? targetRect
      : currentOrigin
        ? toRect(currentOrigin)
        : source;
    animationGenerationRef.current += 1;
    animationRef.current?.cancel();
    setCloseMotion({ from: current, to: destination });
    setPhase("closing");
  }, [getOriginRect, originId, phase, reducedMotion, source, targetRect]);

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
        <img className="viewer-neighbor viewer-neighbor--previous" data-viewer-neighbor src={previous.displayUrl} alt="" aria-hidden="true" style={targetRect} />
      ) : null}
      {next && photos.length > 1 ? (
        <img className="viewer-neighbor viewer-neighbor--next" data-viewer-neighbor src={next.displayUrl} alt="" aria-hidden="true" style={targetRect} />
      ) : null}
      <img
        ref={cloneRef}
        className="viewer-clone"
        data-viewer-clone
        data-phase={phase}
        data-motion={reducedMotion ? "opacity" : "rect"}
        data-duration={duration}
        data-source-left={source.left}
        data-source-top={source.top}
        data-source-width={source.width}
        data-source-height={source.height}
        data-target-left={(phase === "closing" ? closeMotion?.to : targetRect)?.left}
        data-target-top={(phase === "closing" ? closeMotion?.to : targetRect)?.top}
        data-target-width={(phase === "closing" ? closeMotion?.to : targetRect)?.width}
        data-target-height={(phase === "closing" ? closeMotion?.to : targetRect)?.height}
        data-close-start-left={closeMotion?.from.left}
        data-close-start-top={closeMotion?.from.top}
        data-close-start-width={closeMotion?.from.width}
        data-close-start-height={closeMotion?.from.height}
        src={photo.displayUrl}
        alt={`照片 ${activeIndex + 1}`}
        style={renderedRect}
      />
      <div className="viewer-toolbar">
        <span className="viewer-counter">
          {String(activeIndex + 1).padStart(2, "0")} / {String(photos.length).padStart(2, "0")}
        </span>
        <div className="viewer-actions">
          {photo.downloadUrl ? <a className="viewer-action" href={photo.downloadUrl} download aria-label="下载照片">↓</a> : null}
          <button ref={closeButtonRef} className="viewer-action" type="button" aria-label="关闭照片查看器" onClick={requestClose}>×</button>
        </div>
      </div>
      {photos.length > 1 ? (
        <>
          <button className="viewer-nav viewer-nav--previous" type="button" aria-label="上一张照片" onClick={() => navigate(-1)}>←</button>
          <button className="viewer-nav viewer-nav--next" type="button" aria-label="下一张照片" onClick={() => navigate(1)}>→</button>
        </>
      ) : null}
    </div>
  );
}

function containRect(width: number, height: number, viewportWidth: number, viewportHeight: number): Rect {
  const availableWidth = Math.max(1, viewportWidth - 96);
  const availableHeight = Math.max(1, viewportHeight - 128);
  const scale = Math.min(availableWidth / width, availableHeight / height);
  const renderedWidth = width * scale;
  const renderedHeight = height * scale;
  return { left: (viewportWidth - renderedWidth) / 2, top: (viewportHeight - renderedHeight) / 2, width: renderedWidth, height: renderedHeight };
}

function rectFrame(rect: Rect): Keyframe {
  return { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`, opacity: 1 };
}

function toRect(rect: Rect): Rect {
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

function trapFocus(event: React.KeyboardEvent, container: HTMLElement | null): void {
  if (!container) return;
  const focusable = Array.from(container.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'));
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
