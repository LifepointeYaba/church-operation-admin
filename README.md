# church-operation-admin

LifePointe Church admin dashboard (PRD v3): member register, Sunday attendance, weekly headcount, trends, call lists, settings, users & roles, and audit log. Accounts are created in-app (Users & roles) with role-based permissions; see `src/lib/permissions.ts`.

Next.js 15 (App Router) · Postgres on Neon · Prisma 6 · Auth.js v5 · Tailwind v4 + shadcn/ui · Recharts.

## Setup

```bash
npm install
cp .env.example .env.local  # fill in DATABASE_URL, DIRECT_URL (unpooled host), AUTH_SECRET
npm run db:migrate          # apply prisma/migrations to Neon
npm run db:seed             # import data/just_attendance.csv + data/chart_2026.csv
npm run setup-admin -- --email you@example.org --password 'at-least-10-chars'
npm run dev
```

- `data/` holds the source sheets with personal data. It is git-ignored and must never be committed.
- `npm run db:seed` is idempotent: running it again changes nothing.
- Forgot the password and email isn't set up yet: `npm run setup-admin -- --email you@example.org --password 'new-password' --reset`.

## Environment

| Variable | Needed for |
|---|---|
| `DATABASE_URL` | Neon pooled connection (app) |
| `DIRECT_URL` | Neon direct connection (migrations) |
| `AUTH_SECRET` | Session signing — `openssl rand -base64 32` |
| `APP_URL` | Links in password-reset and year wrap emails; must be the live address before sending the year wrap |
| `BLOB_READ_WRITE_TOKEN` | Optional. Keeps uploaded files and weekly backups in Vercel Blob |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | Optional. Sends password-reset and year wrap emails from a Gmail account. Use an [app password](https://myaccount.google.com/apppasswords), not the normal password |
| `SMTP_URL` | Optional. Use another mail server instead of Gmail (`smtps://user:pass@host:465`), or a local catcher while developing |
| `CRON_SECRET` | Protects `/api/cron/backup` (Vercel sends it automatically) |

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm test` | Unit tests (phone, names, dates, importers) |
| `npm run db:migrate` | `prisma migrate deploy` |
| `npm run db:seed` | Import the CSVs in `data/` |
| `npm run setup-admin` | Create the first Super Admin, or `--reset` any user's password |
| `npm run db:studio` | Prisma Studio |

## Event check-in

**Event check-in** (anyone who can mark attendance) gives a link, QR code and A4 poster where people type their phone number to check in and see their record. New numbers become First Timers.

- **Sunday service**: one permanent code (`/checkin/sunday`). It works on Sundays only and marks people present in the register.
- **Special events**: each has its own code with opening and closing times (Lagos time). They are stored apart from Sundays, so streaks and absent lists don't change. Each also gets its own first timer link with the same times.

If someone checks in and later fills a first timer form with the same number, the form updates the record check-in made.

## Year wrap

**Year wrap** (Admin and Super Admin) builds each member's look back at the year from attendance: preview people, edit categories, team words and the message, send yourself a test, approve, then send one batch a day, with a number you choose for each day.

- People who came once get no wrap. Approving freezes the numbers and creates one private link per person (`/wrapped/<token>`).
- Each person is reserved in the database before their email goes out, so nobody is emailed twice. An email whose fate is unknown becomes **Check** and is never resent automatically.
- Real sending only works from the live site: `APP_URL` must be the public address. Gmail allows about 500 emails a day; the default batch is 100.
- Rules live in `src/lib/wrap-shared.ts`, sending in `src/lib/wrap.ts`.

## Deploying (Vercel)

1. Import the repo in Vercel, add the Neon integration (sets `DATABASE_URL`/`DIRECT_URL`) and the env vars above.
2. Run `npm run db:migrate` against production before the first deploy and after any schema change.
3. `vercel.json` schedules `/api/cron/backup` every Monday 03:00 UTC: CSV backup of members, attendance and headcounts to Blob, permanent removal of people deleted more than 30 days ago, and audit-log trimming to 2 years.

**Sunday freeze:** no deploys from Saturday 6pm to Sunday 3pm (Lagos time) — attendance is being marked.
