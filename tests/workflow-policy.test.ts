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
  /** Run the real step against a stub `gh`; `statuses` is what the status lookup prints. */
  function runWithStubGh(opts: { id: string; statuses: string }) {
    const dir = mkdtempSync(path.join(os.tmpdir(), "smoke-step-"));
    try {
      const stub = `#!/bin/bash
case "$2" in
  */statuses) ${opts.statuses} ;;
  *) echo "${opts.id}" ;;
esac
`;
      writeFileSync(path.join(dir, "gh"), stub);
      chmodSync(path.join(dir, "gh"), 0o755);
      return spawnSync("bash", ["-e", "-c", stepScript("Wait for Vercel production deployment")], {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${dir}:${process.env.PATH}`,
          REPO,
          SHA: "abc123",
          ATTEMPTS: "2",
          INTERVAL_SECONDS: "0",
        },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("continues once Vercel reports success", () => {
    expect(runWithStubGh({ id: "1", statuses: "echo success" }).status).toBe(0);
  });

  it.each(["failure", "error"])("fails at once when Vercel reports %s", (state) => {
    const r = runWithStubGh({ id: "1", statuses: `echo ${state}` });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain(`'${state}'`);
    expect(r.stdout).not.toContain("Attempt 2/2");
  });

  it("times out with an error when no deployment is reported", () => {
    const r = runWithStubGh({ id: "", statuses: "echo success" });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("Attempt 2/2: not reported yet");
    expect(r.stdout).toContain("did not report a successful production deployment");
  });

  it("shows API errors and keeps polling instead of passing", () => {
    const r = runWithStubGh({ id: "1", statuses: 'echo "HTTP 502" >&2; exit 1' });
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
