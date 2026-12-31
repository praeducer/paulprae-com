# DevOps & Deployment Guide

## Deployment Architecture

```
Push to main → CI workflow (lint, test, build) ──┐
             → Vercel Git integration → live ────┴→ Production Smoke → Fail → issue + manual rollback
```

| Workflow                                      | Trigger                   | Purpose                                               |
| --------------------------------------------- | ------------------------- | ----------------------------------------------------- |
| **CI** (`ci.yml`)                             | Push/PR to main           | Lint, format, test, build, quality gates              |
| **Production Smoke** (`production-smoke.yml`) | After CI passes on main   | Wait for Vercel, smoke-test the live site, open issue |
| **Pipeline** (`pipeline.yml`)                 | Manual / Monthly schedule | Full resume generation pipeline + PR creation         |

## Release Path

The Vercel Git integration is the only thing that deploys. It builds a preview for each PR and publishes production on every push to `main`. GitHub Actions holds no Vercel credentials.

Branch protection requires CI on each PR. Vercel does not wait for CI on the merge commit unless the project requires it: in Vercel, open Settings → Build and Deployment → [Deployment Checks](https://vercel.com/docs/deployment-checks), select Add Checks → GitHub, and choose `ci`. Do not add the Production Smoke job there: it waits for the deployment, so each would block the other.

## Required Secrets

Configure these in GitHub repo Settings → Secrets and variables → Actions:

| Secret              | Source                                                  | Used by  |
| ------------------- | ------------------------------------------------------- | -------- |
| `ANTHROPIC_API_KEY` | [console.anthropic.com](https://console.anthropic.com/) | Pipeline |

## Smoke Tests

After every deployment, the smoke test (`scripts/smoke-test.ts`, run via `npm run smoke`) verifies:

1. Homepage returns 200 with expected content ("Paul Prae", "AI Career Assistant")
2. Resume page returns 200 with expected content ("Paul Prae", "Professional Summary", current employer, Modular Earth wording)
3. Resume MD download hash matches the local committed file
4. PDF download returns 200, correct content-type and file signature, size > 10 KB
5. DOCX download returns 200, correct content-type and file signature, size > 5 KB
6. HTTP → HTTPS redirect works
7. Security headers present (HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy)
8. After a release, the commit that passed CI is the one live (`X-Release-Commit` header; set `SMOKE_EXPECT_COMMIT` to check it by hand)

Run locally:

```bash
npm run smoke                                    # Test against https://paulprae.com
SMOKE_TEST_URL=https://preview.vercel.app npm run smoke  # Test against preview
```

## Rollback Procedures

### Failure Handling (Production Smoke)

If Vercel reports a failed deployment, or the smoke test fails, the workflow:

1. Marks the run failed (nothing is rolled back; a deployment that failed to build never went live)
2. Creates a GitHub issue with deployment context and run URL
3. Leaves rollback as a manual operator action

This keeps rollback explicit and auditable.

### Manual Rollback via Vercel CLI

```bash
# List recent production deployments
vercel ls --prod

# Promote a specific deployment to production
vercel promote <deployment-url> --yes
```

### Manual Rollback via Vercel Dashboard

1. Go to [vercel.com](https://vercel.com) → Project → Deployments
2. Find the last known-good deployment
3. Click "..." → "Promote to Production"

After an Instant Rollback, Vercel stops assigning new deployments to the production domain. Promote a deployment to resume automatic releases; until then Production Smoke fails its release commit check.

### Resume Content Rollback

Each pipeline run archives the resume to `data/generated/versions/`. To restore a previous version:

```bash
# List available versions
ls data/generated/versions/

# Restore a specific version
cp data/generated/versions/Paul-Prae-Resume-YYYY-MM-DD-<sha>.md data/generated/Paul-Prae-Resume.md
npm run export && npm run check:fix

# Commit and deploy
git add data/generated/ public/Paul-Prae-Resume.*
git commit -m "revert: restore resume from YYYY-MM-DD"
git push
```

## Quality Gates

CI runs `npm run check:quick -- --ci` which validates:

- **Data files** — `career-data.json` and resume markdown exist and are non-empty
- **Resume quality** — expected sections present, sufficient positions/bullets, quantification density >= 30%, key companies included, reasonable length
- **Public downloads** — PDF, DOCX, MD in `public/` match `data/generated/` (hash comparison)

In CI mode (`--ci`), results are output as:

- GitHub Actions annotations (`::error::` for failures)
- Step summary table in `$GITHUB_STEP_SUMMARY`

## Pipeline Workflow

The Pipeline workflow (`pipeline.yml`) runs the full resume generation pipeline in CI:

```bash
# Trigger manually from GitHub Actions UI or CLI
gh workflow run pipeline.yml
gh workflow run pipeline.yml -f force=true -f auto_approve=true
```

It creates a PR with generated changes rather than pushing directly to main, keeping human review in the loop.

The workflow also runs on a monthly schedule (1st of each month at 9 AM UTC) to keep the resume fresh.

## Vercel Configuration

- **Framework:** Auto-detected Next.js (server-rendered with API routes)
- **Build command:** `npm run build`
- **Output directory:** `.next/` (managed by Vercel)
- **Compute:** Fluid Compute (Pro plan) — streaming AI responses via `/api/chat`
- **Deploy:** Vercel Git integration only (see [Release Path](#release-path)).

## Monitoring

- **Deployment history:** Vercel records each production deployment on GitHub under the `Production` environment.
- **Badges:** CI and Production Smoke status badges are in README.md.
- **Failure notifications:** GitHub notifies repo owner on workflow failures by default. Additionally, a failed Production Smoke run opens an issue.
