---
description: Deploy resume static site to Vercel
allowed-tools: Bash
---

Deploy paulprae.com to Vercel. The app is a server-rendered Next.js site with AI chat (`/api/chat`) and static resume pages.

1. Ensure the resume exists: if not, run `npm run pipeline` (or at least `npm run generate`).
2. Run quality checks: `npm run check`
3. Build: `npm run build`
4. Deploy: merge a PR to `main`. Do not run `vercel --prod`; the Vercel Git integration is the only production release path.

Report the deployment URL and any errors. After CI passes on `main`, the `Production Smoke` workflow checks the live site. See `docs/devops.md` (Release Path).
