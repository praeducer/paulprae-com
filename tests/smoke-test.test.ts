/** Smoke-check contract: checks must fail on broken content, not only on bad status codes. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { _testExports } from "../scripts/smoke-test";
import { CURRENT_EMPLOYER } from "../lib/constants";

const { checkDownload, checkHttpsRedirect, checkResumePage } = _testExports;

const respond = (body: string, init?: ResponseInit) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(body, init)),
  );

afterEach(() => vi.unstubAllGlobals());

describe("checkDownload", () => {
  const check = () => checkDownload("PDF", "resume.pdf", "application/pdf", 1, "%PDF-");
  const headers = { "content-type": "application/pdf" };

  it("accepts a real file", async () => {
    respond("%PDF-1.7" + "x".repeat(2048), { headers });
    expect((await check()).passed).toBe(true);
  });

  it("rejects an error page served as a PDF", async () => {
    respond("<html>" + "x".repeat(2048), { headers });
    expect(await check()).toMatchObject({ passed: false, detail: "invalid file signature" });
  });
});

describe("checkHttpsRedirect", () => {
  it("accepts a redirect to HTTPS", async () => {
    respond("", { status: 308, headers: { location: "https://paulprae.com/" } });
    expect((await checkHttpsRedirect()).passed).toBe(true);
  });

  it("rejects content served over plain HTTP", async () => {
    respond("ok");
    expect((await checkHttpsRedirect()).passed).toBe(false);
  });
});

describe("checkResumePage", () => {
  const good = `Paul Prae Professional Summary ${CURRENT_EMPLOYER} Mission-driven company`;

  it("accepts current career facts", async () => {
    respond(good);
    expect((await checkResumePage()).passed).toBe(true);
  });

  it.each([
    ["missing employer", good.replace(CURRENT_EMPLOYER, "Arine"), "current employer"],
    ["stale nonprofit claim", `${good} a not-for-profit organization`, "stale nonprofit"],
  ])("rejects %s", async (_name, html, detail) => {
    respond(html);
    const result = await checkResumePage();
    expect(result.passed).toBe(false);
    expect(result.detail).toContain(detail);
  });
});
