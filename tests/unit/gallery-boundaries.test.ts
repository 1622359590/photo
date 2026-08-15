import { describe, expect, it } from "vitest";

import { resolveCoverKeys } from "../../apps/web/src/server/cover-assets";
import { visibleRowRange } from "../../apps/web/src/components/gallery/virtualized-range";
import { flipTransform, normalMotionKeyframes } from "../../apps/web/src/components/gallery/viewer-motion";
import { isStrictUuid } from "../../apps/web/src/server/uuid";
import { attachmentDisposition } from "../../apps/web/src/server/content-disposition";
import { advancePublicationHighWater } from "../../apps/web/src/components/gallery/publication-poll";

describe("gallery boundary helpers", () => {
  it("uses the mobile cover as the desktop fallback when it is the only configured cover", () => {
    expect(resolveCoverKeys("", "covers/mobile-only.jpg")).toEqual({
      desktop: "covers/mobile-only.jpg",
      mobile: "covers/mobile-only.jpg",
    });
  });

  it("keeps virtualization bounded near the final rows when the viewport is below the wall", () => {
    const rows = Array.from({ length: 100 }, (_, index) => ({ top: index * 110, height: 100 }));
    expect(visibleRowRange(rows, { top: 20_000, bottom: 20_800 }, 2)).toEqual({
      first: 97,
      last: 99,
    });
  });

  it("builds fixed-target FLIP keyframes using only transform and opacity", () => {
    const source = { left: 10, top: 20, width: 100, height: 80 };
    const target = { left: 200, top: 100, width: 500, height: 400 };
    expect(flipTransform(source, target)).toBe("translate(-190px, -80px) scale(0.2, 0.2)");
    const frames = normalMotionKeyframes(source, target);
    expect(frames).toEqual([
      { transform: "translate(-190px, -80px) scale(0.2, 0.2)", opacity: 1 },
      { transform: "translate(0px, 0px) scale(1, 1)", opacity: 1 },
    ]);
    expect(Object.keys(frames[0]!)).not.toEqual(expect.arrayContaining(["left", "top", "width", "height"]));
  });

  it.each([
    ["1-2-3", false],
    ["00000000-0000-0000-0000-000000000000", false],
    ["notauuid0-0000-4000-8000-000000000000", false],
    ["11111111-1111-4111-8111-111111111111", true],
  ])("strictly validates UUID %s", (value, expected) => {
    expect(isStrictUuid(value)).toBe(expected);
  });

  it("encodes the original filename in attachment disposition", () => {
    expect(attachmentDisposition("团队 合照.jpg")).toBe(
      "attachment; filename*=UTF-8''%E5%9B%A2%E9%98%9F%20%E5%90%88%E7%85%A7.jpg",
    );
  });

  it("advances a publication poll high-water mark from the first page only", () => {
    const initial = "2026-08-15T01:00:00.000Z|11111111-1111-4111-8111-111111111111";
    const newest = "2026-08-15T03:00:00.000Z|33333333-3333-4333-8333-333333333333";
    const olderPageHead = "2026-08-15T02:00:00.000Z|22222222-2222-4222-8222-222222222222";

    const afterFirst = advancePublicationHighWater(initial, newest, true);
    expect(afterFirst).toBe(newest);
    expect(advancePublicationHighWater(afterFirst, olderPageHead, false)).toBe(newest);
  });
});
