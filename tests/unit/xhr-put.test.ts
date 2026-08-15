import { afterEach, describe, expect, it, vi } from "vitest";

import { uploadOne } from "../../apps/web/src/components/upload/xhr-put";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("uploadOne cancellation", () => {
  it("does not request a signature when the signal is already aborted", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const controller = new AbortController();
    controller.abort();
    const file = new File(["photo"], "photo.jpg", { type: "image/jpeg" });

    await expect(uploadOne("summer-party", file, () => undefined, controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("aborts an in-flight signature request", async () => {
    let observedSignal: AbortSignal | undefined;
    const fetch = vi.fn((_url: string, init?: RequestInit) => {
      observedSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("已取消", "AbortError")), {
          once: true,
        });
      });
    });
    vi.stubGlobal("fetch", fetch);
    const controller = new AbortController();
    const file = new File(["photo"], "photo.jpg", { type: "image/jpeg" });

    const uploading = uploadOne("summer-party", file, () => undefined, controller.signal);
    controller.abort();

    await expect(uploading).rejects.toMatchObject({ name: "AbortError" });
    expect(observedSignal).toBe(controller.signal);
  });

  it("does not start the PUT when cancellation wins as signing completes", async () => {
    let resolveSignature!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => {
      resolveSignature = resolve;
    })));
    const xhrConstructor = vi.fn();
    vi.stubGlobal("XMLHttpRequest", xhrConstructor);
    const controller = new AbortController();
    const file = new File(["photo"], "photo.jpg", { type: "image/jpeg" });

    const uploading = uploadOne("summer-party", file, () => undefined, controller.signal);
    controller.abort();
    resolveSignature(new Response(JSON.stringify({
      objectKey: "originals/event/upload/source",
      url: "https://oss.example/upload",
      headers: { "Content-Type": "image/jpeg" },
      expiresAt: "2026-08-15T00:15:00.000Z",
      receipt: "receipt",
    }), { status: 200, headers: { "Content-Type": "application/json" } }));

    await expect(uploading).rejects.toMatchObject({ name: "AbortError" });
    expect(xhrConstructor).not.toHaveBeenCalled();
  });
});
