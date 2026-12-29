/**
 * E2E smoke tests — verifies critical pages render and basic interactions work.
 *
 * These tests mock the /api/chat endpoint to avoid burning API tokens.
 * Run: npx playwright test
 */

import { test, expect } from "@playwright/test";

// ─── Page Rendering ─────────────────────────────────────────────────────────

test.describe("page rendering", () => {
  test("homepage renders chat interface with welcome message", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Paul Prae", level: 1 })).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByRole("textbox", { name: "Chat message" })).toBeVisible();
  });

  test("homepage shows quick action chips", async ({ page }) => {
    await page.goto("/");
    // Chips render after client hydration — wait for one to appear
    await expect(page.getByRole("button", { name: /tailored resume/i })).toBeVisible({
      timeout: 15_000,
    });
  });

  test("resume page renders with content", async ({ page }) => {
    await page.goto("/resume");
    await expect(page.getByRole("heading", { name: "Paul Prae" })).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByRole("heading", { name: "Professional Summary" })).toBeVisible({
      timeout: 10_000,
    });
  });

  test("resume page has download links", async ({ page }) => {
    await page.goto("/resume");
    // Use the contact row PDF link (has file size label) to avoid matching SiteNav's PDF link too
    const pdfLink = page.locator('a[href*="Resume.pdf"]').filter({ hasText: /KB/ });
    await expect(pdfLink).toBeVisible({ timeout: 10_000 });
  });

  test("tools page renders with tool chips", async ({ page }) => {
    await page.goto("/tools");
    await expect(page.locator("p").filter({ hasText: "Job Search Tools" }).first()).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByRole("button", { name: "Cover Letter" })).toBeVisible({
      timeout: 10_000,
    });
  });

  test("tools page has noindex meta tag", async ({ page }) => {
    await page.goto("/tools");
    const robots = page.locator('meta[name="robots"]');
    await expect(robots).toHaveAttribute("content", /noindex/);
  });
});

// ─── Navigation ─────────────────────────────────────────────────────────────

test.describe("navigation", () => {
  test("homepage has link to resume page", async ({ page }) => {
    await page.goto("/");
    const resumeLink = page.locator('a[href="/resume"]').first();
    await expect(resumeLink).toBeVisible({ timeout: 10_000 });
  });
});

// ─── API Validation ─────────────────────────────────────────────────────────

test.describe("API validation", () => {
  test("/api/chat returns 400 for empty body", async ({ request }) => {
    const res = await request.post("/api/chat", { data: {} });
    expect(res.status()).toBe(400);
  });

  test("/api/chat returns 400 for invalid JSON", async ({ request }) => {
    const res = await request.post("/api/chat", {
      headers: { "Content-Type": "application/json" },
      data: "{invalid json}",
    });
    expect(res.status()).toBe(400);
  });

  test("/api/chat returns 400 for empty messages", async ({ request }) => {
    const res = await request.post("/api/chat", { data: { messages: [] } });
    expect(res.status()).toBe(400);
  });
});

// ─── Chat Interaction (Mocked) ──────────────────────────────────────────────

test.describe("chat interaction", () => {
  test("sending a message shows user message in thread", async ({ page }) => {
    // Mock the chat API to return a simple streaming response
    await page.route("**/api/chat", async (route) => {
      // Return a minimal AI SDK UI message stream response
      const body =
        [
          { type: "start", messageId: "msg-1" },
          { type: "text-start", id: "text-1" },
          { type: "text-delta", id: "text-1", delta: "Hello! I'm Paul's AI assistant." },
          { type: "text-end", id: "text-1" },
          { type: "finish" },
        ]
          .map((part) => `data: ${JSON.stringify(part)}\n\n`)
          .join("") + "data: [DONE]\n\n";

      await route.fulfill({
        status: 200,
        contentType: "text/event-stream; charset=utf-8",
        headers: { "x-vercel-ai-ui-message-stream": "v1" },
        body,
      });
    });

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Paul Prae", level: 1 })).toBeVisible({
      timeout: 10_000,
    });

    // Type a message in the composer
    const composer = page.locator('textarea, input[type="text"], [role="textbox"]').first();
    await composer.fill("Tell me about Paul's experience");
    await composer.press("Enter");

    await expect(page.getByText("Hello! I'm Paul's AI assistant.", { exact: true })).toBeVisible();

    // The user message should appear in the thread
    await expect(page.locator("text=Tell me about Paul's experience")).toBeVisible({
      timeout: 5_000,
    });
  });

  test("hitting the rate limit shows a message instead of a blank reply", async ({ page }) => {
    await page.route("**/api/chat", (route) =>
      route.fulfill({
        status: 429,
        contentType: "text/plain;charset=UTF-8",
        body: "Too many requests. Please try again in a minute.",
      }),
    );

    await page.goto("/");
    const composer = page.getByRole("textbox", { name: "Chat message" });
    await composer.fill("Tell me about Paul's experience");
    await composer.press("Enter");

    await expect(page.getByText("A quick breather.", { exact: true })).toBeVisible({
      timeout: 10_000,
    });
  });

  test("a failed connection shows a general error message", async ({ page }) => {
    await page.route("**/api/chat", (route) => route.abort());

    await page.goto("/");
    const composer = page.getByRole("textbox", { name: "Chat message" });
    await composer.fill("Tell me about Paul's experience");
    await composer.press("Enter");

    await expect(page.getByText("A little plot twist.", { exact: true })).toBeVisible({
      timeout: 10_000,
    });
  });
});

test.describe("narrow viewport", () => {
  for (const path of ["/", "/resume", "/tools"]) {
    test(`${path} has no horizontal overflow at 320px`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 812 });
      await page.goto(path);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});
