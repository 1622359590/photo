export type GallerySourceItem = {
  id: string;
  width: number;
  height: number;
};

export type GalleryLayoutItem<T extends GallerySourceItem = GallerySourceItem> = Omit<
  T,
  "width" | "height"
> & {
  width: number;
  height: number;
  intrinsicWidth: number;
  intrinsicHeight: number;
  left: number;
  top: number;
};

export type GalleryRow<T extends GallerySourceItem = GallerySourceItem> = {
  items: Array<GalleryLayoutItem<T>>;
  top: number;
  width: number;
  height: number;
  complete: boolean;
};

export function layoutJustified<T extends GallerySourceItem>(
  items: readonly T[],
  containerWidth: number,
  targetHeight: number,
  gap: number,
): Array<GalleryRow<T>> {
  const rows: Array<GalleryRow<T>> = [];
  let pending: T[] = [];
  let ratioSum = 0;
  let top = 0;

  const appendRow = (complete: boolean): void => {
    const availableWidth = complete
      ? containerWidth - gap * (pending.length - 1)
      : ratioSum * targetHeight;
    const height = complete ? availableWidth / ratioSum : targetHeight;
    let left = 0;
    const rowItems = pending.map((item) => {
      const width = (item.width / item.height) * height;
      const laidOut = {
        ...item,
        width,
        height,
        intrinsicWidth: item.width,
        intrinsicHeight: item.height,
        left,
        top,
      } as GalleryLayoutItem<T>;
      left += width + gap;
      return laidOut;
    });
    const width = Math.max(0, left - gap);
    rows.push({ items: rowItems, top, width, height, complete });
    top += height + gap;
    pending = [];
    ratioSum = 0;
  };

  for (const item of items) {
    if (item.width <= 0 || item.height <= 0) continue;
    pending.push(item);
    ratioSum += item.width / item.height;
    if (ratioSum * targetHeight + gap * (pending.length - 1) >= containerWidth) {
      appendRow(true);
    }
  }

  if (pending.length > 0) appendRow(false);
  return rows;
}
