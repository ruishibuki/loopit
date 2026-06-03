# Loopit

Loopit is a React + Vite + TypeScript task manager for game daily, weekly, seasonal, and manual routines.

## Local Development

```bash
npm install
npm run dev
```

## Production Build

```bash
npm run build
```

The production output is generated in `dist/`.

Preview the production build locally:

```bash
npm run preview
```

## Deploy To Vercel

Recommended settings:

- Framework Preset: `Vite`
- Build Command: `npm run build`
- Output Directory: `dist`
- Install Command: `npm install`

`vercel.json` rewrites all app routes to `index.html`, so direct reloads such as `/overlay` and `/overlay-settings` do not return 404.

## Deploy To Netlify

Recommended settings:

- Build Command: `npm run build`
- Publish Directory: `dist`

`public/_redirects` is copied into `dist/_redirects` during the Vite build and rewrites app routes to `index.html`.

`netlify.toml` also defines the build command and publish directory.

## SPA Reload Check

After deployment, open these URLs directly in a new browser tab:

- `/`
- `/overlay`
- `/overlay-settings`

Each route should load the Loopit app instead of a platform 404 page.

## Asset Path Notes

Images imported from `src/assets`, such as `src/assets/shibuki-rui-icon.jpg`, are bundled by Vite with hashed production paths.

If a future asset is placed in `public`, reference it from the app with an absolute root path:

```tsx
<img src="/image-name.png" alt="" />
```

Do not reference local filesystem paths in production UI.

## localStorage Keys

Production keys:

- `loopit:app-state:v1`
- `loopit:overlay-settings:v1`
- `loopit:onboardingCompleted`

Legacy development keys are migrated automatically when data is saved:

- `game-routine-manager:v1`
- `game-routine-manager:overlay-settings:v1`

## Public Release Checklist

- `npm run build` succeeds.
- `dist/` is generated.
- `dist/_redirects` exists after build for Netlify.
- `netlify.toml` points Netlify to `npm run build` and `dist`.
- Vercel uses `vercel.json` rewrites.
- Direct reload works on `/overlay` and `/overlay-settings`.
- Onboarding appears only when `loopit:onboardingCompleted` is missing or `false`.
- Backup code create, copy, and restore work through localStorage.
- Theme switching works in dark and light modes.
