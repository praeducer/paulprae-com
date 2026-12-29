/** Failure-path contract tests. All AI calls are intercepted; no API credits needed. */
import { test, expect, type Page } from "@playwright/test";

const prompt = "Tell me about Paul's experience";
const genericTitle = "A little plot twist.";
const genericDetail =
  "I couldn't finish that reply. Try again, or take the scenic route through Paul's resume.";

function stream(parts: object[]) {
  return parts.map((part) => `data: ${JSON.stringify(part)}\n\n`).join("") + "data: [DONE]\n\n";
}

const success = stream([
  { type: "start", messageId: "reply-recovered" },
  { type: "text-start", id: "text-1" },
  { type: "text-delta", id: "text-1", delta: "Back on track. Paul builds AI platforms." },
  { type: "text-end", id: "text-1" },
  { type: "finish" },
]);

async function ask(page: Page, path = "/") {
  await page.goto(path);
  await page.getByRole("textbox", { name: "Chat message" }).fill(prompt);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
}

for (const path of ["/", "/tools"]) {
  test(`streamed provider failure is safe, visible and recoverable on ${path}`, async ({
    page,
  }) => {
    let calls = 0;
    const sentPrompts: string[] = [];
    await page.route("**/api/chat", async (route) => {
      calls++;
      const { messages, mode } = route.request().postDataJSON();
      expect(mode).toBe(path === "/" ? "chat" : "tools");
      sentPrompts.push(messages.at(-1).parts[0].text);
      await route.fulfill({
        contentType: "text/event-stream",
        headers: { "x-vercel-ai-ui-message-stream": "v1" },
        body:
          calls === 1
            ? stream([{ type: "error", errorText: "Private provider detail: balance exhausted" }])
            : success,
      });
    });
    await ask(page, path);
    const card = page.getByRole("group", { name: genericTitle });
    await expect(card).toBeVisible();
    expect(await card.evaluate((el) => el.closest("[aria-live]")?.getAttribute("aria-live"))).toBe(
      "polite",
    );
    await expect(card).toHaveAttribute("aria-atomic", "true");
    await expect(card).toContainText(genericDetail);
    await expect(page.getByText("Private provider detail", { exact: false })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Copy message" })).toHaveCount(0);
    await expect(card.getByRole("link", { name: "View resume" })).toHaveAttribute(
      "href",
      "/resume",
    );
    expect(calls).toBe(1); // Never retry an API call automatically.
    const retry = card.getByRole("button", { name: "Try again", exact: true });
    await retry.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Back on track. Paul builds AI platforms.")).toBeVisible();
    await expect(card).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Chat message" })).toBeFocused();
    await expect(page.getByText(prompt, { exact: true })).toHaveCount(1);
    expect(sentPrompts).toEqual([prompt, prompt]);
  });
}

test("a partial reply is preserved when the stream fails", async ({ page }) => {
  await page.route("**/api/chat", (route) =>
    route.fulfill({
      contentType: "text/event-stream",
      headers: { "x-vercel-ai-ui-message-stream": "v1" },
      body: stream([
        { type: "start", messageId: "partial" },
        { type: "text-start", id: "t1" },
        { type: "text-delta", id: "t1", delta: "Paul has led AI teams." },
        {
          type: "error",
          errorText: "An error occurred while generating a response. Please try again.",
        },
      ]),
    }),
  );
  await ask(page);
  await expect(page.getByText("Paul has led AI teams.", { exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: genericTitle })).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy message" })).toBeVisible();
});

test("oversized history offers a fresh chat, not a retry loop", async ({ page }) => {
  await page.route("**/api/chat", (route) =>
    route.fulfill({ status: 413, body: "Request body too large" }),
  );
  await ask(page);
  const card = page.getByRole("group", { name: "Time for a fresh page." });
  await expect(card).toBeVisible();
  await expect(card).toContainText("Starting over clears this conversation");
  await expect(card.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Regenerate response" })).toHaveCount(0);
  await card.getByRole("link", { name: "Start a new chat" }).click();
  await expect(page.getByRole("textbox", { name: "Chat message" })).toBeEmpty();
  await expect(page.getByText(prompt, { exact: true })).toHaveCount(0);
});

test("HTTP error pages are not rendered or exposed", async ({ page }) => {
  await page.route("**/api/chat", (route) =>
    route.fulfill({
      status: 502,
      contentType: "text/html",
      body: '<h1>Private upstream failure</h1><script>alert("unsafe")</script>',
    }),
  );
  await ask(page);
  await expect(page.getByRole("group", { name: genericTitle })).toBeVisible();
  await expect(page.getByText("Private upstream failure", { exact: true })).toHaveCount(0);
});

test("rate limiting asks for a pause without background retries", async ({ page }) => {
  await page.clock.install();
  let calls = 0;
  await page.route("**/api/chat", (route) => {
    calls++;
    return route.fulfill({ status: 429, body: "Too many requests. Please try again in a minute." });
  });
  await ask(page);
  const card = page.getByRole("group", { name: "A quick breather." });
  await expect(card).toContainText("Please wait a minute");
  await expect(card.getByRole("button", { name: "Try again" })).toBeVisible();
  await page.clock.fastForward(65_000);
  expect(calls).toBe(1);
});

test("timeout survives rerenders and clears after a successful retry", async ({ page }) => {
  await page.clock.install();
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  await page.route("**/api/chat", async (route) => {
    calls++;
    if (calls === 1) await blocked;
    await route
      .fulfill({
        contentType: "text/event-stream",
        headers: { "x-vercel-ai-ui-message-stream": "v1" },
        body: success,
      })
      .catch(() => {});
  });
  try {
    await ask(page);
    await expect(page.getByRole("status", { name: "Generating response" })).toBeVisible();
    await page.clock.fastForward(35_000);
    await page.getByRole("textbox", { name: "Chat message" }).fill("An unsent draft");
    await page.clock.fastForward(26_000);
    const card = page.getByRole("group", { name: "That took the scenic route." });
    await expect(card).toBeVisible();
    await expect(page.getByRole("status", { name: "Generating response" })).toHaveCount(0);
    await card.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("Back on track. Paul builds AI platforms.")).toBeVisible();
    await expect(card).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Chat message" })).toHaveValue(
      "An unsent draft",
    );
  } finally {
    release();
  }
});

for (const width of [320, 375]) {
  test(`mobile dark mode keeps recovery controls visible at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await page.route("**/api/chat", (route) => route.abort());
    await ask(page);
    const card = page.getByRole("group", { name: genericTitle });
    await expect(card).toBeVisible();
    const retry = card.getByRole("button", { name: "Try again", exact: true });
    await expect(retry).toBeInViewport();
    const bounds = await retry.boundingBox();
    expect(bounds!.height).toBeGreaterThanOrEqual(44);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  });
}

test("retry cannot send duplicate requests while a reply is pending", async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  await page.route("**/api/chat", async (route) => {
    calls++;
    if (calls === 1) return route.abort();
    await pending;
    return route.fulfill({
      contentType: "text/event-stream",
      headers: { "x-vercel-ai-ui-message-stream": "v1" },
      body: success,
    });
  });
  try {
    await ask(page);
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(page.getByRole("status", { name: "Generating response" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Send message", exact: true })).toBeDisabled();
    expect(calls).toBe(2);
    release();
    await expect(page.getByText("Back on track. Paul builds AI platforms.")).toBeVisible();
    expect(calls).toBe(2);
  } finally {
    release();
  }
});

test("an empty HTTP 200 stream still offers recovery", async ({ page }) => {
  let calls = 0;
  await page.route("**/api/chat", (route) => {
    calls++;
    return route.fulfill({
      contentType: "text/event-stream",
      headers: { "x-vercel-ai-ui-message-stream": "v1" },
      body: calls === 1 ? stream([{ type: "finish" }]) : success,
    });
  });
  await ask(page);
  const card = page.getByRole("group", { name: genericTitle });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByText("Back on track. Paul builds AI platforms.")).toBeVisible();
  await expect(card).toHaveCount(0);
});
