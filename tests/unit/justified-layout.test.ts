import { describe, expect, it } from "vitest";

import { layoutJustified } from "../../apps/web/src/components/gallery/justified-layout";

const mixedPhotos = [
  { id: "portrait-a", width: 800, height: 1200 },
  { id: "landscape-a", width: 1600, height: 900 },
  { id: "square", width: 1000, height: 1000 },
  { id: "landscape-b", width: 1800, height: 1200 },
  { id: "portrait-b", width: 900, height: 1600 },
  { id: "panorama", width: 2400, height: 900 },
  { id: "landscape-c", width: 1400, height: 1000 },
  { id: "portrait-c", width: 1000, height: 1500 },
  { id: "square-b", width: 1200, height: 1200 },
] as const;

describe("layoutJustified", () => {
  for (const containerWidth of [375, 768, 1440]) {
    it(`fills every completed row within one pixel at ${containerWidth}px`, () => {
      const gap = containerWidth < 768 ? 6 : 10;
      const rows = layoutJustified(mixedPhotos, containerWidth, 220, gap);

      expect(rows.length).toBeGreaterThan(1);
      for (const row of rows.filter((candidate) => candidate.complete)) {
        const occupiedWidth =
          row.items.reduce((sum, item) => sum + item.width, 0) +
          gap * (row.items.length - 1);
        expect(Math.abs(occupiedWidth - containerWidth)).toBeLessThanOrEqual(1);
      }
    });
  }

  it("keeps source order and returns only positive geometry", () => {
    const rows = layoutJustified(mixedPhotos, 768, 220, 10);
    const laidOut = rows.flatMap((row) => row.items);

    expect(laidOut.map((item) => item.id)).toEqual(mixedPhotos.map((item) => item.id));
    for (const item of laidOut) {
      expect(item.width).toBeGreaterThan(0);
      expect(item.height).toBeGreaterThan(0);
      expect(item.left).toBeGreaterThanOrEqual(0);
      expect(item.top).toBeGreaterThanOrEqual(0);
    }
  });

  it("leaves the final row unstretched and left aligned", () => {
    const targetHeight = 220;
    const gap = 10;
    const containerWidth = 768;
    const rows = layoutJustified(mixedPhotos, containerWidth, targetHeight, gap);
    const finalRow = rows.at(-1);

    expect(finalRow).toBeDefined();
    expect(finalRow?.complete).toBe(false);
    expect(finalRow?.items[0]?.left).toBe(0);
    expect(finalRow?.height).toBe(targetHeight);
    expect(finalRow?.width).toBeLessThan(containerWidth);
  });
});
