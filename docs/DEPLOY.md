# Deploying Skyglide to Vercel

Skyglide is a static Vite site. It has no server functions, no database and no
environment variables. The build writes static files to `dist/`.

## Prerequisites

- Node 20.19+ (or 22.12+) and npm.
- A Vercel account (dashboard or CLI).

## Build locally

```bash
npm install
npm run typecheck
npm test
npm run build
npm run preview   # serves dist/ on http://127.0.0.1:4173
```

## Vercel dashboard

1. Push the repository to GitHub, GitLab or Bitbucket.
2. In Vercel, choose **Add New… → Project** and import the repository.
3. Use these settings:
   - **Framework Preset:** Vite
   - **Install Command:** `npm install`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
   - **Environment Variables:** none
4. Click **Deploy**.

`vercel.json` in the repository root contains the same settings, plus a long
`Cache-Control` header for the hashed files under `/assets/`.

## Vercel CLI

```bash
npm i -g vercel
vercel          # preview deployment
vercel --prod   # production deployment
```

## Notes

- `vite.config.ts` sets `base: './'`, so the same `dist/` folder also works on
  any static host (Netlify, GitHub Pages, Cloudflare Pages, S3) and under a
  sub-path.
- There is no client-side router, so no rewrite rules are needed.
- `index.html` and `public/favicon.svg` are served from the site root.
- The only external request is the Google Font stylesheet (Outfit) with a
  system font fallback. The game works offline after the first load if the
  font cannot be fetched.
- Saves live in the browser under the `skyglide.save` localStorage key. They
  are per browser and are not synced by the deploy.
- For mobile testing, open the HTTPS deploy URL on the phone. Motion permission
  (tilt) needs HTTPS and a tap on the **Tilt controls** toggle in Settings on
  iOS 13+.
