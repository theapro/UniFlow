# UniFlow — Live Demo

A standalone, frontend-only demo of the UniFlow admin dashboard. It needs no
backend, database, login or API keys: every request is served by an in-browser
fake backend (`lib/mock`) with realistic sample data.

- No login: opening the site goes straight to the dashboard as a demo admin.
- All pages and actions work (create / edit / delete, schedule builder, AI
  schedule generator, attendance & grades editors, AI test chat, receptionist,
  university data, Google Sheets sync simulation, access control, ...).
- Changes are saved in the visitor's browser (`localStorage`) only, so every
  visitor gets their own sandbox. Use **Settings → Reset demo** (or the user
  menu → *Reset demo data*) to restore the initial data.

## Run locally

```bash
npm install
npm run dev
```

Open http://localhost:3000.

## Deploy to Vercel

1. Push this `demo` folder to a Git repository (or import the monorepo and set
   **Root Directory** to `demo`).
2. In Vercel: **Add New → Project**, select the repository.
3. Framework preset: **Next.js** (auto-detected). No environment variables are
   required.
4. Deploy.

Or with the CLI from this folder:

```bash
npx vercel --prod
```

## How it works

- `lib/axios.ts` — axios instance with a custom adapter that routes every call
  to `dispatch()` instead of the network.
- `lib/mock/core.ts` — tiny router and response helpers (same
  `{ success, message, data }` envelope as the real backend).
- `lib/mock/db.ts` — seeded data model persisted to `localStorage`.
- `lib/mock/handlers/*` — endpoint implementations grouped by feature.
