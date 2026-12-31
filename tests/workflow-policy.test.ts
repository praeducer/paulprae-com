/**
 * Workflow policy — the privileged deploy workflow must only run for a
 * successful CI run that originated from a push to main in this repository.
 *
 * deploy.yml is parsed as text (no YAML dependency); the job-level `if`
 * expression is evaluated with a deliberately tiny `&&` / `==` evaluator that
 * throws on any other syntax, so the policy cannot silently drift.
 */

import { describe, it, expect } from "vitest";
import { spawnSync } from "child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import os from "os";
import path from "path";

const read = (f: string) => readFileSync(path.join(process.cwd(), ".github/workflows", f), "utf8");
const deploy = read("deploy.yml");
const ci = read("ci.yml");

type Run = {
  conclusion: string;
  event: string;
  head_branch: string;
  head_repository: { full_name: string };
};

const REPO = "praeducer/paulprae-com";

function deployCondition(): string {
  const m = deploy.match(/^ {4}if:\s*(>-|\|)?\s*\n?([\s\S]*?)\n {4}\S+:/m);
  if (!m) throw new Error("deploy job `if:` not found");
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
    throw new Error(`unsupported operand in deploy condition: ${t}`);
  };
  return deployCondition()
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

describe("deploy.yml trust gate", () => {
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
    expect(deploy).toMatch(/workflow_run:\s*\n\s*workflows: \["CI"\]\s*\n\s*branches: \[main\]/);
    expect(deploy).not.toContain("pull_request_target");
  });

  it("checks out the verified CI head sha only", () => {
    expect(deploy).toContain("ref: ${{ github.event.workflow_run.head_sha }}");
  });
});

/** Extract a step's multi-line `run: |` script exactly as GitHub executes it. */
function stepScript(name: string): string {
  const step = deploy.split(/^ {6}- /m).find((s) => s.startsWith(`name: ${name}\n`));
  const body = step?.match(/^ {8}run: \|\n((?: {10}.*\n|\s*\n)+)/m)?.[1];
  if (!body) throw new Error(`run script for step "${name}" not found`);
  return body.replace(/^ {10}/gm, "");
}

describe("deploy.yml preview step", () => {
  const TOKEN = "stub-token-value";

  function runWithStubCli(cli: string) {
    const dir = mkdtempSync(path.join(os.tmpdir(), "deploy-step-"));
    try {
      const output = path.join(dir, "github-output");
      writeFileSync(output, "");
      writeFileSync(path.join(dir, "vercel"), `#!/bin/bash\n${cli}\n`);
      chmodSync(path.join(dir, "vercel"), 0o755);
      const result = spawnSync("bash", ["-e", "-c", stepScript("Deploy preview")], {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${dir}:${process.env.PATH}`,
          GITHUB_OUTPUT: output,
          VERCEL_TOKEN: TOKEN,
          VERCEL_ORG_ID: "team_stub",
        },
      });
      return { ...result, githubOutput: readFileSync(output, "utf8") };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("prints the CLI diagnostic and preserves its exit code on failure", () => {
    const r = runWithStubCli('echo "from stdout"; echo "token is not valid" >&2; exit 7');
    expect(r.status).toBe(7);
    expect(r.stdout).toContain("from stdout");
    expect(r.stdout).toContain("token is not valid");
    expect(r.githubOutput).toBe("");
  });

  it("publishes the deployment URL on success", () => {
    const r = runWithStubCli('echo "https://paulprae-abc.vercel.app"');
    expect(r.status).toBe(0);
    expect(r.githubOutput).toBe("url=https://paulprae-abc.vercel.app\n");
  });

  it("fails when the CLI succeeds without a deployment URL", () => {
    expect(runWithStubCli('echo "done"').status).toBe(1);
  });

  it("passes the token by environment, never as an argument", () => {
    const r = runWithStubCli('echo "args: $*"; exit 1');
    expect(r.stdout).toContain("args: deploy");
    expect(r.stdout).not.toContain(TOKEN);
    expect(deploy).not.toContain("--token");
  });

  it("pins the CLI version and bounds the job", () => {
    expect(deploy).toMatch(/npm i -g vercel@\d+\.\d+\.\d+$/m);
    expect(deploy).toMatch(/^ {4}timeout-minutes: \d+$/m);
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
