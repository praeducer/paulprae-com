/**
 * Convert text to a URL-safe slug for HTML id attributes and deep-linking.
 *
 * Used by the section nav, heading components, and resume parser.
 * Note: validate-docs.ts has its own `headingToSlug()` tuned for
 * GitHub-flavored markdown compatibility — leave that separate.
 */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

/**
 * Returns `target="_blank"` and `rel="noopener noreferrer"` for external URLs.
 * Returns an empty object for internal URLs so the attributes are omitted.
 *
 * Usage: `<a href={href} {...externalLinkProps(href)}>` in markdown renderers,
 * footer links, and anywhere external links need safe defaults.
 */
export function externalLinkProps(href?: string): {
  target?: "_blank";
  rel?: "noopener noreferrer";
} {
  if (!href?.startsWith("http")) return {};
  return { target: "_blank", rel: "noopener noreferrer" };
}

/**
 * Turn a failed /api/chat request into a message for the visitor.
 *
 * The AI SDK transport drops the HTTP status and keeps only the response body as
 * the error text, so this matches the wording used in app/api/chat/route.ts.
 * Unknown errors get a general message, so raw error pages are never shown.
 */
export function chatErrorMessage(error: string): string {
  if (/too many requests|rate limited/i.test(error)) {
    return "Too many requests — please wait a moment and try again.";
  }
  if (/too many messages|too large|maximum length/i.test(error)) {
    return "This chat has grown too long — please refresh the page to start a new one.";
  }
  return "Something went wrong — please try again.";
}
