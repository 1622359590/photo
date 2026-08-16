# MVP deployment

Use Node.js 22.12–22.x, pnpm 10.15.1, and PostgreSQL 13 or newer. The schema uses PostgreSQL's built-in `gen_random_uuid()` and does not require optional contrib extensions. Configure all four runtime variables shown in `.env.example`: `DATABASE_URL`, `OSS_MASTER_KEY_B64`, `APP_ORIGIN`, and `UPLOAD_SESSION_KEY_B64`. Both Base64 keys must be independent canonical encodings of exactly 32 random bytes. Keep them in the deployment secret store; changing either key invalidates encrypted credentials or active upload sessions.

Apply migrations before starting application processes:

```bash
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm build
```

Create the sole initial administrator once, through environment variables rather than command-line arguments or shell history:

```bash
ADMIN_USERNAME=owner ADMIN_PASSWORD='a deployment-secret of 16+ characters' pnpm admin:create
```

The command refuses to run after any administrator exists. Remove `ADMIN_USERNAME` and `ADMIN_PASSWORD` from the process environment immediately afterward.

Start the production web bundle and one standalone worker process with:

```bash
pnpm --filter @team-photo/web start
pnpm --filter @team-photo/worker start
```

The production web process listens on `0.0.0.0:3200`. Point the BaoTa/Nginx reverse proxy to `http://127.0.0.1:3200`; expose only ports 80 and 443 publicly.

The worker artifact is built at `apps/worker/dist/index.mjs`. A deployment health check can validate the exact Node startup boundary with `pnpm worker:smoke`. Run only one worker for the MVP; queue leasing remains safe if a replacement overlaps briefly. On shutdown, send `SIGTERM` and allow up to 45 seconds.

OSS originals remain private. The optional access domain must be HTTPS and its connection test must be able to read the temporary test object. Event deletion hides the event immediately, cascades database children, and queues known private OSS keys for worker cleanup.

The first issued PUT authorization permanently freezes the configured OSS Region, Endpoint, Bucket, AccessKey ID, and Secret for this installation. This prevents in-flight uploads from being stranded if an administrator edits storage settings. The access domain and maximum file-size policy remain editable. To move existing data to another OSS location, migrate the objects and database as a planned deployment instead of changing the live settings form.
