/** Regression contract: corrected company facts survive stale LinkedIn imports. */
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import os from "os";
import { execFileSync } from "child_process";
import { normalizePositions, normalizeProjects } from "../lib/ingest/normalizers";
import { SYSTEM_PROMPTS } from "../lib/generated/system-prompts";
import { stripHtmlComments } from "../lib/markdown";

const stale = "Modular Earth is a not-for-profit organization that supports free software.";
const corrected = "Modular Earth is a mission-driven company that supports free software.";

function position(company: string, description: string) {
  return {
    "Company Name": company,
    Title: "Founder",
    Location: "Georgia",
    "Started On": "Dec 2022",
    "Finished On": "",
    Description: description,
  };
}
function project(title: string, description: string) {
  return {
    Title: title,
    Description: description,
    Url: "",
    "Started On": "Dec 2022",
    "Finished On": "",
  };
}

describe("Modular Earth source correction", () => {
  it("does not restore the old classification from a stale position export", () => {
    expect(normalizePositions([position("Modular Earth", stale)])[0].description).toBe(corrected);
  });
  it("does not restore the old classification from a stale project export", () => {
    const rows = [project("Modular Earth", "Not-for-profit organization building free software.")];
    expect(normalizeProjects(rows)[0].description).toBe(
      "Mission-driven company building free software.",
    );
  });
  it("is idempotent and does not change dates or unrelated facts", () => {
    const [result] = normalizePositions([position("Modular Earth", corrected)]);
    expect(result.description).toBe(corrected);
    expect(result.startDate).toBe("2022-12");
    expect(result.endDate).toBeNull();
    expect(result.title).toBe("Founder");
  });
  it("does not rewrite another organization or a similar name", () => {
    for (const name of ["Other Charity", "Modular Earth Foundation"]) {
      expect(normalizePositions([position(name, stale)])[0].description).toBe(stale);
      expect(normalizeProjects([project(name, stale)])[0].description).toBe(stale);
    }
  });
  it("does not rewrite unrelated charity work inside Modular Earth's description", () => {
    const description = "Builds tools for a not-for-profit organization and nonprofit partners.";
    expect(normalizePositions([position("Modular Earth", description)])[0].description).toBe(
      description,
    );
  });
});

describe("Modular Earth live content", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const read = (name: string) => fs.readFileSync(path.join(root, name), "utf8");
  const company = JSON.parse(read("data/sources/knowledge/career/companies.json")).find(
    (c: { id: string }) => c.id === "modular-earth",
  );
  const projectSource = JSON.parse(read("data/sources/knowledge/career/projects.json")).find(
    (c: { id: string }) => c.id === "modular-earth",
  );
  const data = JSON.parse(read("data/generated/career-data.json"));

  it("pins the verified company and project classification", () => {
    expect(company.type).toBe("company");
    expect(company.description).toMatch(/^Mission-driven company/);
    expect(projectSource.project_type).toBe("social-impact");
    expect(projectSource.description).toMatch(/^Mission-driven company/);
  });
  it("uses the corrected position and project data", () => {
    const positionData = data.positions.find(
      (p: { company: string }) => p.company === "Modular Earth",
    );
    const projectEntry = data.knowledge.find((p: { title: string }) => p.title === "projects");
    const projectData = JSON.parse(projectEntry.content).find(
      (p: { id: string }) => p.id === "modular-earth",
    );
    expect(positionData.description).toMatch(/^Modular Earth is a mission-driven company/);
    expect(projectData.description).toMatch(/^Mission-driven company/);
  });
  it.each(Object.keys(SYSTEM_PROMPTS) as (keyof typeof SYSTEM_PROMPTS)[])(
    "does not reintroduce nonprofit facts in the %s prompt",
    (mode) => {
      expect(SYSTEM_PROMPTS[mode]).not.toContain("Modular Earth is a not-for-profit organization");
      expect(SYSTEM_PROMPTS[mode]).not.toContain("Modular Earth nonprofit");
      expect(SYSTEM_PROMPTS[mode]).toContain(company.description);
      expect(SYSTEM_PROMPTS[mode]).toContain(projectSource.description);
    },
  );
  it("keeps the approved and downloadable Markdown identical after metadata removal", () => {
    const approved = read("data/generated/Paul-Prae-Resume.md");
    const download = read("public/Paul-Prae-Resume.md");
    expect(download.trim()).toBe(stripHtmlComments(approved).trim());
    expect(download).toMatch(/Mission-driven company building free, open-source AI agents/);
    expect(download).not.toMatch(/not.for.profit|nonprofit/i);
  });
});

describe("Modular Earth full ingestion", () => {
  it("corrects a stale CSV without editing it, including a forced rerun", () => {
    const root = path.resolve(import.meta.dirname, "..");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "modular-earth-ingest-"));
    const source = path.join(dir, "data/sources/linkedin");
    fs.mkdirSync(source, { recursive: true });
    const knowledge = path.join(dir, "data/sources/knowledge/career");
    fs.mkdirSync(knowledge, { recursive: true });
    fs.writeFileSync(path.join(knowledge, "profile.json"), JSON.stringify({ name: "Test Person" }));
    const positions =
      "Company Name,Title,Location,Started On,Finished On,Description\nModular Earth,Founder,Georgia,Dec 2022,," +
      stale +
      "\n";
    fs.writeFileSync(path.join(source, "Positions.csv"), positions);
    try {
      for (let run = 0; run < 2; run++) {
        execFileSync(
          process.execPath,
          [
            path.join(root, "node_modules/tsx/dist/cli.mjs"),
            path.join(root, "scripts/ingest-linkedin.ts"),
            "--force",
          ],
          { cwd: dir, stdio: "pipe" },
        );
        const result = JSON.parse(
          fs.readFileSync(path.join(dir, "data/generated/career-data.json"), "utf8"),
        );
        expect(result.positions[0].description).toBe(corrected);
        expect(result.positions[0].company).toBe("Modular Earth");
      }
      expect(fs.readFileSync(path.join(source, "Positions.csv"), "utf8")).toBe(positions);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
