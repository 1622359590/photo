"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function DeleteEventButton({ eventId, eventName }: { eventId: string; eventName: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    if (!window.confirm(`确认删除活动“${eventName}”？照片会停止公开并进入私有对象清理队列。`)) return;
    setError(null);
    const response = await fetch(`/api/admin/events/${eventId}`, { method: "DELETE" });
    if (!response.ok) {
      setError("删除活动失败");
      return;
    }
    router.push("/admin/events");
    router.refresh();
  }

  return (
    <section aria-label="删除活动">
      <h2>删除活动</h2>
      <button type="button" onClick={() => void remove()}>删除活动</button>
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
