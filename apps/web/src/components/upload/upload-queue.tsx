"use client";

import { useEffect, useRef, useState } from "react";

import { uploadOne } from "./xhr-put";

const acceptedExtensions = ".jpg,.jpeg,.png,.webp,.heic,.heif,.dng,.cr2,.nef,.arw";

type QueueItem = {
  id: string;
  file: File;
  progress: number;
  status: "ready" | "uploading" | "complete" | "failed" | "cancelled";
  error?: string;
};

export function UploadLinkCards({ eventId }: { eventId: string }) {
  const [links, setLinks] = useState<{
    configured: boolean;
    publicUrl: string;
    publicQrCode: string;
    uploadUrl?: string;
    uploadQrCode?: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/admin/events/${eventId}/upload-link`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("load failed");
        setLinks((await response.json()) as NonNullable<typeof links>);
      })
      .catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          setError("无法读取二维码状态");
        }
      });
    return () => controller.abort();
  }, [eventId]);

  async function rotate() {
    if (!links) return;
    const confirmRotation = links.configured;
    if (confirmRotation && !window.confirm("旋转上传二维码会立即让旧二维码失效，是否继续？")) return;
    setError(null);
    const response = await fetch(`/api/admin/events/${eventId}/upload-link`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirmRotation }),
    });
    if (!response.ok) {
      setError(response.status === 409 ? "二维码状态已变化，请刷新页面后确认轮换" : "无法生成上传二维码");
      return;
    }
    setLinks((await response.json()) as typeof links);
  }

  return (
    <section aria-label="活动二维码">
      <h2>活动二维码</h2>
      <button type="button" disabled={!links} onClick={() => void rotate()}>
        {!links ? "读取二维码状态…" : links.configured ? "旋转上传二维码" : "生成二维码"}
      </button>
      {error ? <p role="alert">{error}</p> : null}
      {links ? (
        <div>
          <QrCard label="公开相册二维码" url={links.publicUrl} image={links.publicQrCode} filename="public-album-qr.png" />
          {links.uploadUrl && links.uploadQrCode ? (
            <QrCard label="工作人员上传二维码" url={links.uploadUrl} image={links.uploadQrCode} filename="staff-upload-qr.png" />
          ) : links.configured ? (
            <p>上传二维码已配置。为安全起见，原始上传链接只在生成或旋转时显示一次。</p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function QrCard({ label, url, image, filename }: { label: string; url: string; image: string; filename: string }) {
  return (
    <article>
      <h3>{label}</h3>
      <img src={image} alt={label} />
      <p>{url}</p>
      <button type="button" onClick={() => void navigator.clipboard.writeText(url)}>
        复制链接
      </button>
      <a href={image} download={filename}>
        下载二维码
      </a>
    </article>
  );
}

export function UploadQueue({ eventSlug, acceptingUploads }: { eventSlug: string; acceptingUploads: boolean }) {
  const [items, setItems] = useState<QueueItem[]>([]);
  const [sessionReady, setSessionReady] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const initialized = useRef(false);
  const controllers = useRef(new Map<string, AbortController>());

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    const token = new URLSearchParams(window.location.hash.slice(1)).get("token");
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    if (!token) {
      setSessionError("上传链接无效");
      return;
    }
    void fetch("/api/uploads/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventSlug, token }),
    })
      .then(async (response) => {
        if (!response.ok) {
          const payload = (await response.json().catch(() => ({}))) as { error?: string };
          setSessionError(payload.error ?? "上传链接已失效");
          return;
        }
        setSessionReady(true);
      })
      .catch(() => setSessionError("上传会话初始化失败"));
  }, [eventSlug]);

  useEffect(() => {
    if (!acceptingUploads || sessionError || !sessionReady) return;
    const active = items.filter((item) => item.status === "uploading").length;
    items
      .filter((item) => item.status === "ready")
      .slice(0, Math.max(0, 3 - active))
      .forEach((item) => {
        const controller = new AbortController();
        controllers.current.set(item.id, controller);
        setItems((current) => current.map((candidate) => (candidate.id === item.id ? { ...candidate, status: "uploading" } : candidate)));
        void uploadOne(
          eventSlug,
          item.file,
          (progress) =>
            setItems((current) => current.map((candidate) => (candidate.id === item.id ? { ...candidate, progress } : candidate))),
          controller.signal,
        )
          .then(() => setItems((current) => current.map((candidate) => (candidate.id === item.id ? { ...candidate, progress: 100, status: "complete" } : candidate))))
          .catch((error: unknown) =>
            setItems((current) =>
              current.map((candidate) =>
                candidate.id === item.id
                  ? {
                      ...candidate,
                      status: error instanceof DOMException && error.name === "AbortError" ? "cancelled" : "failed",
                      error: error instanceof Error ? error.message : "上传失败",
                    }
                  : candidate,
              ),
            ),
          )
          .finally(() => controllers.current.delete(item.id));
      });
  }, [acceptingUploads, items, sessionError, sessionReady]);

  function addFiles(files: FileList | null) {
    if (!files) return;
    setItems((current) => [
      ...current,
      ...Array.from(files).map((file) => ({
        id: crypto.randomUUID(),
        file,
        progress: 0,
        status: "ready" as const,
      })),
    ]);
  }

  function retry(id: string) {
    setItems((current) =>
      current.map((item) => {
        if (item.id !== id) return item;
        const { error: _error, ...retryable } = item;
        return { ...retryable, progress: 0, status: "ready" };
      }),
    );
  }

  return (
    <section>
      <h1>上传活动照片</h1>
      {!acceptingUploads ? <p role="alert">当前活动已暂停上传</p> : null}
      {sessionError ? <p role="alert">{sessionError}</p> : null}
      <label>
        选择照片
        <input type="file" multiple accept={acceptedExtensions} disabled={!acceptingUploads || Boolean(sessionError)} onChange={(event) => addFiles(event.currentTarget.files)} />
      </label>
      <ul aria-label="上传队列">
        {items.map((item) => (
          <li key={item.id}>
            <strong>{item.file.name}</strong> {item.progress}% {statusText(item.status)}
            {item.status === "uploading" ? <button type="button" onClick={() => controllers.current.get(item.id)?.abort()}>取消</button> : null}
            {(item.status === "failed" || item.status === "cancelled") ? <button type="button" onClick={() => retry(item.id)}>重试</button> : null}
            {item.error ? <span role="alert"> {item.error}</span> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function statusText(status: QueueItem["status"]): string {
  return { ready: "等待上传", uploading: "上传中", complete: "已完成", failed: "上传失败", cancelled: "已取消" }[status];
}
