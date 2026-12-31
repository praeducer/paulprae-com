/** Smoke-check contract: checks must fail on broken content, not only on bad status codes. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { _testExports } from "../scripts/smoke-test";
import { CURRENT_EMPLOYER } from "../lib/constants";

const { checkDownload, checkHttpsRedirect, checkReleaseCommit, checkResumePage } = _testExports;

const respond = (body: string, init?: ResponseInit) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(body, init)),
  );

afterEach(() => vi.unstubAllGlobals());

describe("checkReleaseCommit", () => {
  const reply = (commit?: string, status = 200) =>
    new Response(null, { status, headers: commit ? { "x-release-commit": commit } : {} });

  it("waits for the expected commit to replace the previous one", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(reply("old"))
      .mockRejectedValueOnce(new Error("reset"))
      .mockResolvedValueOnce(reply("new"));
    vi.stubGlobal("fetch", fetchMock);
    expect((await checkReleaseCommit("new", 5, 0)).passed).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["an older commit stays live", reply("old"), "live commit: old"],
    ["the header is missing", reply(), "no x-release-commit header"],
    ["the site is erroring", reply("new", 500), "HTTP 500"],
  ])("fails when %s", async (_name, response, detail) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    const result = await checkReleaseCommit("new", 2, 0);
    expect(result.passed).toBe(false);
    expect(result.detail).toContain(detail);
  });
});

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
