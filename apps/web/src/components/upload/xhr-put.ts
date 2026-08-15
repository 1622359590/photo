export type SignedUpload = {
  objectKey: string;
  url: string;
  headers: Record<string, string>;
  expiresAt: string;
  receipt: string;
};

export async function uploadOne(
  eventSlug: string,
  file: File,
  onProgress: (percent: number) => void,
  signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  const signed = await requestJson<SignedUpload>("/api/uploads/sign", {
    eventSlug,
    fileName: file.name,
    contentType: file.type || "application/octet-stream",
    sizeBytes: file.size,
  }, signal);
  signal.throwIfAborted();
  await putWithXhr(signed, file, onProgress, signal);
  await requestJson("/api/uploads/complete", {
    eventSlug,
    objectKey: signed.objectKey,
    fileName: file.name,
    contentType: file.type || "application/octet-stream",
    sizeBytes: file.size,
    expiresAt: signed.expiresAt,
    receipt: signed.receipt,
  }, signal);
}

function requestJson<T>(url: string, body: unknown, signal: AbortSignal): Promise<T> {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  }).then(async (response) => {
    if (!response.ok) {
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      throw new Error(payload.error ?? "上传请求失败");
    }
    return response.json() as Promise<T>;
  });
}

function putWithXhr(
  signed: SignedUpload,
  file: File,
  onProgress: (percent: number) => void,
  signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    signal.addEventListener("abort", abort, { once: true });
    xhr.open("PUT", signed.url);
    Object.entries(signed.headers).forEach(([name, value]) => xhr.setRequestHeader(name, value));
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onerror = () => reject(new Error("上传失败"));
    xhr.onabort = () => reject(new DOMException("已取消", "AbortError"));
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`上传失败（${xhr.status}）`));
    };
    xhr.onloadend = () => signal.removeEventListener("abort", abort);
    xhr.send(file);
  });
}
