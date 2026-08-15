import { requireAdmin } from "@/server/auth/require-admin";

export default async function NewEventPage() {
  await requireAdmin();
  return (
    <main>
      <h1>创建活动</h1>
      <EventForm action="/api/admin/events" submitLabel="保存活动" />
    </main>
  );
}

export function EventForm({
  action,
  submitLabel,
  defaults = {},
}: {
  action: string;
  submitLabel: string;
  defaults?: Partial<{
    slug: string;
    name: string;
    description: string;
    eventDate: string;
    location: string;
    desktopCoverKey: string;
    mobileCoverKey: string;
    logoKey: string;
    themeColor: string;
    acceptingUploads: boolean;
    publicDownloads: boolean;
  }>;
}) {
  return (
    <form action={action} method="post">
      <p>
        <label>
          活动名称
          <input name="name" required defaultValue={defaults.name} />
        </label>
      </p>
      <p>
        <label>
          活动 Slug
          <input name="slug" required pattern="[a-z0-9-]{3,64}" defaultValue={defaults.slug} />
        </label>
      </p>
      <p>
        <label>
          活动日期
          <input name="eventDate" type="date" required defaultValue={defaults.eventDate} />
        </label>
      </p>
      <p>
        <label>
          地点
          <input name="location" defaultValue={defaults.location} />
        </label>
      </p>
      <p>
        <label>
          活动说明
          <textarea name="description" defaultValue={defaults.description} />
        </label>
      </p>
      <p>
        <label>
          桌面封面 Key
          <input name="desktopCoverKey" defaultValue={defaults.desktopCoverKey} />
        </label>
      </p>
      <p>
        <label>
          移动端封面 Key
          <input name="mobileCoverKey" defaultValue={defaults.mobileCoverKey} />
        </label>
      </p>
      <p>
        <label>
          Logo Key
          <input name="logoKey" defaultValue={defaults.logoKey} />
        </label>
      </p>
      <p>
        <label>
          主题色
          <input name="themeColor" defaultValue={defaults.themeColor ?? "#111827"} />
        </label>
      </p>
      <p>
        <label>
          <input
            name="acceptingUploads"
            type="checkbox"
            defaultChecked={defaults.acceptingUploads ?? true}
          />
          接受上传
        </label>
      </p>
      <p>
        <label>
          <input
            name="publicDownloads"
            type="checkbox"
            defaultChecked={defaults.publicDownloads ?? true}
          />
          允许公开下载
        </label>
      </p>
      <button type="submit">{submitLabel}</button>
    </form>
  );
}
