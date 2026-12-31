/**
 * Workflow policy — the post-deploy smoke workflow must only run for a
 * successful CI run that originated from a push to main in this repository.
 *
 * production-smoke.yml is parsed as text (no YAML dependency); the job-level `if`
 * expression is evaluated with a deliberately tiny `&&` / `==` evaluator that
 * throws on any other syntax, so the policy cannot silently drift.
 */

import { describe, it, expect } from "vitest";
import { spawnSync } from "child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import os from "os";
import path from "path";

const read = (f: string) => readFileSync(path.join(process.cwd(), ".github/workflows", f), "utf8");
const smoke = read("production-smoke.yml");
const ci = read("ci.yml");

type Run = {
  conclusion: string;
  event: string;
  head_branch: string;
  head_repository: { full_name: string };
};

const REPO = "praeducer/paulprae-com";

function smokeCondition(): string {
  const m = smoke.match(/^ {4}if:\s*(>-|\|)?\s*\n?([\s\S]*?)\n {4}\S+:/m);
  if (!m) throw new Error("smoke job `if:` not found");
  return m[2]
    .replace(/^\s*\$\{\{/, "")
    .replace(/\}\}\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function evaluate(run: Run): boolean {
  const ctx: Record<string, string> = {
    "github.repository": REPO,
    "github.event.workflow_run.conclusion": run.conclusion,
    "github.event.workflow_run.event": run.event,
    "github.event.workflow_run.head_branch": run.head_branch,
    "github.event.workflow_run.head_repository.full_name": run.head_repository.full_name,
  };
  const value = (tok: string): string => {
    const t = tok.trim();
    if (/^'[^']*'$/.test(t)) return t.slice(1, -1);
    if (t in ctx) return ctx[t];
    throw new Error(`unsupported operand in smoke condition: ${t}`);
  };
  return smokeCondition()
    .split("&&")
    .every((clause) => {
      const parts = clause.split("==");
      if (parts.length !== 2) throw new Error(`unsupported clause: ${clause}`);
      return value(parts[0]) === value(parts[1]);
    });
}

const good: Run = {
  conclusion: "success",
  event: "push",
  head_branch: "main",
  head_repository: { full_name: REPO },
};

describe("production-smoke.yml trust gate", () => {
  it("allows a successful CI push run on main from this repository", () => {
    expect(evaluate(good)).toBe(true);
  });

  it.each([
    ["failed run", { conclusion: "failure" }],
    ["cancelled run", { conclusion: "cancelled" }],
    ["pull_request run", { event: "pull_request" }],
    ["non-main branch", { head_branch: "fix/chat-error-message" }],
    ["fork run named main", { head_repository: { full_name: "attacker/paulprae-com" } }],
    [
      "fork pull_request run named main",
      { event: "pull_request", head_repository: { full_name: "attacker/x" } },
    ],
  ])("rejects %s", (_name, override) => {
    expect(evaluate({ ...good, ...override })).toBe(false);
  });

  it("keeps the workflow_run trigger scoped to CI on main", () => {
    expect(smoke).toMatch(/workflow_run:\s*\n\s*workflows: \["CI"\]\s*\n\s*branches: \[main\]/);
    expect(smoke).not.toContain("pull_request_target");
  });

  it("checks out the verified CI head sha only", () => {
    expect(smoke).toContain("ref: ${{ github.event.workflow_run.head_sha }}");
  });
});

/** Extract a step's multi-line `run: |` script exactly as GitHub executes it. */
function stepScript(name: string): string {
  const step = smoke.split(/^ {6}- /m).find((s) => s.startsWith(`name: ${name}\n`));
  const body = step?.match(/^ {8}run: \|\n((?: {10}.*\n|\s*\n)+)/m)?.[1];
  if (!body) throw new Error(`run script for step "${name}" not found`);
  return body.replace(/^ {10}/gm, "");
}

describe("production-smoke.yml deployment wait", () => {
  // The decoys come first: only Vercel's own "Production" record may be used.
  const DEPLOYMENTS = [
    { id: 8, environment: "production", creator: { login: "praeducer" } },
    { id: 7, environment: "Production", creator: { login: "praeducer" } },
    { id: 9, environment: "Preview", creator: { login: "vercel[bot]" } },
    { id: 1, environment: "Production", creator: { login: "vercel[bot]" } },
  ];

  /**
   * Run a real step against stub `gh` and `npm`. `statuses` is what the status
   * lookup runs, `tip` what the main lookup runs, `smokeExit` the smoke result.
   */
  function runStep(
    step: string,
    opts: { deployments?: object[]; statuses?: string; tip?: string; smokeExit?: number },
  ) {
    const dir = mkdtempSync(path.join(os.tmpdir(), "smoke-step-"));
    const output = path.join(dir, "output");
    const stub = (name: string, body: string) => {
      writeFileSync(path.join(dir, name), `#!/bin/bash\n${body}\n`);
      chmodSync(path.join(dir, name), 0o755);
    };
    try {
      writeFileSync(output, "");
      stub(
        "gh",
        `case "$2" in
  */commits/main) ${opts.tip ?? "echo abc123"} ;;
  */deployments/1/statuses) ${opts.statuses ?? "echo success"} ;;
  */deployments\\?*sha=abc123*) jq -r "$4" <<< '${JSON.stringify(opts.deployments ?? DEPLOYMENTS)}' ;;
  *) echo "unexpected gh call: $*" >&2; exit 1 ;;
esac`,
      );
      stub("npm", `exit ${opts.smokeExit ?? 0}`);
      const result = spawnSync("bash", ["-e", "-c", stepScript(step)], {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${dir}:${process.env.PATH}`,
          GITHUB_OUTPUT: output,
          REPO,
          SHA: "abc123",
          ATTEMPTS: "2",
          INTERVAL_SECONDS: "0",
        },
      });
      return { ...result, output: readFileSync(output, "utf8") };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  const runWithStubGh = (opts: Parameters<typeof runStep>[1]) =>
    runStep("Wait for Vercel production deployment", opts);
  const runSmoke = (opts: Parameters<typeof runStep>[1]) => runStep("Smoke test production", opts);

  it("skips a commit that main has moved past", () => {
    const r = runWithStubGh({ statuses: "echo failure", tip: "echo newer" });
    expect(r.status).toBe(0);
    expect(r.output).toContain("superseded=true");
    expect(smoke).toContain("if: steps.wait.outputs.superseded != 'true'");
  });

  it("does not skip when the main lookup fails", () => {
    const r = runWithStubGh({ statuses: "echo failure", tip: "exit 1" });
    expect(r.status).toBe(1);
    expect(r.output).toBe("");
  });

  it("keeps the smoke failure while the commit is still current", () => {
    expect(runSmoke({ smokeExit: 1 }).status).toBe(1);
    expect(runSmoke({ smokeExit: 1, tip: "exit 1" }).status).toBe(1);
    expect(runSmoke({ smokeExit: 0 }).status).toBe(0);
  });

  it("does not report a smoke failure caused by a newer commit", () => {
    expect(runSmoke({ smokeExit: 1, tip: "echo newer" }).status).toBe(0);
  });

  it("continues once Vercel reports success", () => {
    expect(runWithStubGh({ statuses: "echo success" }).status).toBe(0);
  });

  it.each(["failure", "error"])("fails at once when Vercel reports %s", (state) => {
    const r = runWithStubGh({ statuses: `echo ${state}` });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain(`'${state}'`);
    expect(r.stdout).not.toContain("Attempt 2/2");
  });

  it("times out with an error when no deployment is reported", () => {
    const r = runWithStubGh({ deployments: DEPLOYMENTS.slice(0, -1) });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("Attempt 2/2: not reported yet");
    expect(r.stdout).toContain("did not report a successful production deployment");
  });

  it("shows API errors and keeps polling instead of passing", () => {
    const r = runWithStubGh({ statuses: 'echo "HTTP 502" >&2; exit 1' });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("HTTP 502");
    expect(r.stdout).toContain("Attempt 2/2");
  });
});

describe("single release path", () => {
  it("never deploys and holds no Vercel credentials", () => {
    const secrets = [...smoke.matchAll(/secrets\.(\w+)/g)].map((m) => m[1]);
    expect(new Set(secrets)).toEqual(new Set(["GITHUB_TOKEN"]));
    expect(smoke).not.toMatch(/\bvercel (deploy|promote|--prod)\b/);
    expect(smoke).toMatch(/^ {4}timeout-minutes: \d+$/m);
  });

  it("smoke-tests production and can read deployments and open issues", () => {
    expect(stepScript("Smoke test production")).toMatch(/^npm run smoke \|\|/m);
    expect(smoke).toMatch(/^ +SMOKE_TEST_URL: https:\/\/paulprae\.com$/m);
    expect(smoke).toMatch(/^ {6}deployments: read$/m);
    expect(smoke).toMatch(/^ {6}issues: write$/m);
    expect(smoke).toMatch(/^ +GH_REPO: \$\{\{ github\.repository \}\}$/m);
  });

  it("requires the tested commit to be the one that is live", () => {
    expect(smoke).toContain("SMOKE_EXPECT_COMMIT: ${{ github.event.workflow_run.head_sha }}");
  });

  it("scopes concurrency to the gated job so a rejected run cannot cancel a real one", () => {
    expect(smoke).toMatch(/^ {4}concurrency:$/m);
    expect(smoke).not.toMatch(/^concurrency:/m);
  });
});

describe("ci.yml PR safety", () => {
  it("runs on pull_request (never pull_request_target) with read-only permissions", () => {
    expect(ci).toMatch(/^on:[\s\S]*?\n {2}pull_request:/m);
    expect(ci).not.toContain("pull_request_target");
    expect(ci).toMatch(/^permissions:\s*\n {2}contents: read\s*$/m);
    expect(ci).toMatch(/timeout-minutes: \d+/);
  });

  it("runs mocked E2E without provider secrets or live chat", () => {
    expect(ci).toContain("npx playwright install --with-deps chromium");
    expect(ci).toContain("npm run test:e2e -- --workers=2");
    expect(ci).not.toContain("secrets.");
    expect(ci).not.toContain("E2E_LIVE_CHAT");
    expect(ci).toMatch(/retention-days: \d+/);
  });
});
