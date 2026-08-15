import { listEvents } from "@team-photo/db";
import Link from "next/link";

import { requireAdmin } from "@/server/auth/require-admin";

export default async function AdministratorEventsPage() {
  const admin = await requireAdmin();
  const events = await listEvents();

  return (
    <main>
      <header>
        <h1>活动管理</h1>
        <p>已登录：{admin.username}</p>
        <form action="/api/admin/logout" method="post">
          <button type="submit">退出登录</button>
        </form>
      </header>
      <p>
        <Link href="/admin/events/new">创建活动</Link>
      </p>
      {events.length === 0 ? (
        <p>还没有活动。</p>
      ) : (
        <ul>
          {events.map((event) => (
            <li key={event.id}>
              <article>
                <h2>
                  <Link href={`/admin/events/${event.id}`}>{event.name}</Link>
                </h2>
                <p>{event.eventDate}</p>
                <p>{event.desktopCoverKey}</p>
                <p>{event.mobileCoverKey}</p>
              </article>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
