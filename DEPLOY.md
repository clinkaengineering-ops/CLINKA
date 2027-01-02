# CLINKA deployment guide

CLINKA is a monorepo: **Next.js frontend** + **Express/Socket.IO backend** + **PostgreSQL**.

Recommended stack:

| Component | Platform | Why |
|-----------|----------|-----|
| Frontend | [Vercel](https://vercel.com) or Coolify/Dokploy | Native Next.js hosting |
| API + WebSockets | [Coolify](https://coolify.io) or [Dokploy](https://dokploy.com) on your VPS | Full control, WebSocket support |
| Database | Coolify/Dokploy Postgres, Neon, or Supabase | Managed PostgreSQL |
| Redis (optional) | Coolify/Dokploy Redis or Upstash | OAuth state + payout token cache |
| Files | Server storage (`/uploads` volume) | CDN-compatible via `UPLOAD_BASE_URL` |

## 1. Database

1. Create a PostgreSQL database and copy the connection string.
2. Run migrations once (or let the API run them on boot via `start:prod`):

```bash
cd backend
DATABASE_URL="postgresql://..." npm run db:migrate
```

### Backups

The database holds customers' money and projects. Without a copy kept somewhere else there is nothing to go back to.

1. Schedule a **daily** PostgreSQL backup in the platform that runs the database (Coolify: the database's **Backups** tab; a managed database: its own backups), and keep at least 14 days.
2. Keep the copies **off the server** (S3-compatible storage). A copy on the same disk is lost with it.
3. **Restore one** into an empty database before the first paying customer, and every few months after. A backup nobody has restored is not known to work.
4. Take a backup **before every deploy** that carries a migration.

By hand: `pg_dump "$DATABASE_URL" --format=custom --file=clinka.dump`, and into an empty database: `pg_restore --no-owner --dbname "$EMPTY_DATABASE_URL" clinka.dump`.

If a migration stops half way, the API does not start and prints the migration's name and what to do. It is never erased and run again by itself.

## 2. Backend API (Coolify or Dokploy)

Both platforms deploy Node.js apps on your VPS **without you writing a Dockerfile**. They handle builds internally (Nixpacks/buildpacks).

> **DWG upload in the structural assistant needs the Dockerfile build.**
> `backend/Dockerfile` builds LibreDWG 0.15.9622 (`dwg2dxf`), the version the
> assistant was tested with on 1,394 real drawings. In Coolify set the backend's
> **Build Pack** to **Dockerfile** (base directory `backend`); in Dokploy choose
> **Dockerfile** as the build type. The first build takes about 12 minutes
> longer (LibreDWG is compiled); the image needs no build command or start
> command of its own.
>
> With Nixpacks the site works, but there is no converter: a DWG upload answers
> "save it as DXF". Do **not** add a distribution's `libredwg` package instead —
> 0.13.3 read 45 of 116 real drawings empty or in part, and the app refuses a
> converter older than 0.15 for that reason.
>
> The GitHub workflow **Server image (DWG converter)** builds the Dockerfile and
> converts a DWG inside the image whenever the Dockerfile or the cad module
> changes. After a deploy, check it yourself:
> `curl -X POST --data-binary @backend/src/modules/cad/fixtures/sample-villa.dwg -H "Content-Type: application/octet-stream" https://<api>/api/cad/dwg-to-dxf -o out.dxf.gz -w "%{http_code}\n"` → `200`.

> **AI reading in the structural assistant (optional).** The assistant can ask
> an AI model what each sheet of a drawing is and what its unclear layers hold.
> It is off until the backend has the key: add `ANTHROPIC_API_KEY` (a key from
> the Claude Console, kept in the platform's secrets, never in the repository)
> to the backend's environment variables and redeploy. Optional:
> `STRUCTURAL_AI_MODEL` (default `claude-opus-5-6`; `claude-sonnet-5-6` and
> `claude-haiku-5-5` cost less). Every reading is billed to that key's
> organisation; the page shows the button only after a consent line, to
> signed-in engineers, at most twelve readings an hour each. Without the key
> the page shows nothing of it and everything else works as before.

### Coolify

1. Add your Git repo as a new **Application**.
2. Set **Base directory** to `backend`.
3. Set **Build command:** `npm ci && npm run build`
4. Set **Start command:** `npm run start:prod`
5. Set **Port:** `5000`
6. Add env vars from `backend/.env.example` (`NODE_ENV=production`, etc.).
7. Set `API_URL` to your API domain (e.g. `https://api.clinka.com`).
8. Set `CLIENT_URL` to your frontend domain.
9. Set `UPLOAD_DIR=/app/uploads` and mount a **persistent volume** at `/app/uploads`.
10. Set `UPLOAD_BASE_URL` to your public file origin (usually the same as `API_URL`; later you can point this to a CDN domain without changing stored paths).
11. Enable **WebSocket** support in the proxy settings (required for messaging).

### Dokploy

1. Create a new **Application** from your Git repo.
2. Set **Root path** to `backend`.
3. **Build:** `npm ci && npm run build`
4. **Start:** `npm run start:prod`
5. **Port:** `5000`
6. Add the same environment variables as above, including `UPLOAD_DIR` and a persistent volume on `/app/uploads`.
7. Ensure the reverse proxy forwards WebSocket upgrades.

### Work the client does not answer

Every hour the API sends disputes older than three days to the admin. It approves delivered work whose review days have passed with no answer, and pays its engineer, only when `AUTO_APPROVE_UNANSWERED_WORK=true` is set. The first run also takes the projects already waiting: look at them before turning it on.

### Health check

Point your platform health check to `/api/health`.

## 3. Frontend

### Vercel (simplest for Next.js)

1. Import the repo; set **Root Directory** to `frontend`.
2. Add env vars from `frontend/.env.example`:
   - `NEXT_PUBLIC_API_URL` = `https://YOUR-API-URL/api`
   - `NEXT_PUBLIC_PAYMENT_CURRENCY` = `USD`

### Coolify / Dokploy

1. New application, **Base directory:** `frontend`.
2. **Build:** `npm ci && npm run build`
3. **Start:** `npm run start`
4. **Port:** `3000` (or whatever `PORT` is set to)
5. Set `NEXT_PUBLIC_API_URL` at build time.

## 4. Third-party setup

### Google OAuth
- Authorized JavaScript origins: `CLIENT_URL`
- Authorized redirect URI: `{API_URL}/api/auth/google/callback`

### Paymob
- **Redirect URL:** `{CLIENT_URL}/checkout`
- **Webhook URL:** `{API_URL}/api/payments/webhook/paymob`
- Set `PAYMOB_*` credentials from your Paymob dashboard.

### Email (SMTP)
- `backend/assets/email-logo.png` is bundled with the API for branded emails.

## 5. Verify

```bash
curl https://your-api.com/api/health
npm run build
```

## Local development

```bash
npm run dev
cd backend && npm run db:setup   # Postgres via Docker Compose + migrations
```

Copy `backend/.env.example` → `backend/.env` and `frontend/.env.example` → `frontend/.env.local`.

**Note:** `backend/docker-compose.yml` is only for local Postgres — not used in production deployment.
