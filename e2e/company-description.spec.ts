/** Recruiter-facing consistency contract; never calls a paid AI provider. */
import { test, expect } from "@playwright/test";

for (const width of [1280, 375]) {
  test(`Modular Earth has correct wording and working downloads at ${width}px`, async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width, height: 812 });
    await page.goto("/resume");
    const projectLink = page.getByRole("link", { name: "Modular Earth", exact: true });
    await projectLink.scrollIntoViewIfNeeded();
    await expect(projectLink).toHaveAttribute("href", "https://github.com/Modular-Earth-LLC");
    await expect(projectLink).toHaveAttribute("rel", /noopener/);
    await expect(
      page.getByText(/^Mission-driven company building free, open-source AI agents/),
    ).toBeVisible();
    await expect(
      page.getByText(/not-for-profit organization|Modular Earth nonprofit/i),
    ).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );

    for (const [extension, type, signature] of [
      ["md", "text/markdown", "# Paul Prae"],
      ["pdf", "application/pdf", "%PDF-"],
      ["docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "PK"],
    ]) {
      const response = await request.get(`/Paul-Prae-Resume.${extension}`);
      expect(response.status()).toBe(200);
      expect(response.headers()["content-type"]).toContain(type);
      const body = await response.body();
      expect(body.length).toBeGreaterThan(4_000);
      expect(body.subarray(0, signature.length).toString()).toBe(signature);
      if (extension === "md") {
        expect(body.toString()).toContain(
          "Mission-driven company building free, open-source AI agents",
        );
        expect(body.toString()).not.toMatch(/not.for.profit|nonprofit/i);
      }
    }
  });
}
