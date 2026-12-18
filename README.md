# THE LAST SIGNAL — 3D Co-op Survival Horror

Cinematic 3D third-person cooperative sci-fi survival horror adventure set in the machine-ruled world of 2189.

## Run Locally

**Prerequisites:** Node.js 20+

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

## Deploy to Vercel (Frontend + Firebase Cloud Co-op)

1. Push this repository to GitHub.
2. Import the repository in [Vercel](https://vercel.com/new) (Framework Preset: **Vite** — `vercel.json` is already included).
3. Deploy! Single-player mode works immediately.
4. **Enable Google Sign-In & Cloud Co-op on Vercel:**
   - Open [Firebase Console](https://console.firebase.google.com/) -> Project `gen-lang-client-0925832133` -> **Authentication** -> **Settings** -> **Authorized domains**.
   - Add your Vercel domain (e.g. `your-app.vercel.app`).

## Optional: Host Direct Session Co-op Relay (`server.ts`) on Render

Vercel does not host long-lived Express/SSE servers. To enable **Direct Session Co-op** without Google Sign-In:

1. Deploy this repo on [Render](https://render.com) using the included `render.yaml` Blueprint (or run `npm install && npm start` on Railway/Fly.io).
2. Copy the deployed backend URL (e.g. `https://the-last-signal-relay.onrender.com`).
3. In Vercel -> **Project Settings** -> **Environment Variables**, add:
   - `VITE_RELAY_URL` = `https://the-last-signal-relay.onrender.com`
4. Redeploy Vercel so Vite bundles `VITE_RELAY_URL`.
