import { describe, expect, it } from "vitest";

import { processAvailableWork } from "../../src/orchestration";

describe("processAvailableWork", () => {
  it("does not lease media after shutdown begins during cleanup", async () => {
    let stopping = false;
    let mediaLeases = 0;
    const processed = await processAvailableWork(
      () => stopping,
      {
        processCleanup: async () => {
          stopping = true;
          return true;
        },
        processMedia: async () => {
          mediaLeases += 1;
          return true;
        },
      },
    );

    expect(processed).toBe(true);
    expect(mediaLeases).toBe(0);
  });
});
