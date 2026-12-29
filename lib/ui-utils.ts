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

/** Only these known route responses get special recovery advice; never display raw errors. */
export function chatErrorDetails(error: string): {
  title: string;
  description: string;
  recovery: "retry" | "new-chat";
} {
  if (
    /^(Too many requests\. Please try again in a minute\.|The AI service is rate limited\. Please try again in a moment\.)$/i.test(
      error,
    )
  ) {
    return {
      title: "A quick breather.",
      description:
        "Lots of good questions! Please wait a minute before trying again. Paul's resume is always here to explore.",
      recovery: "retry",
    };
  }
  if (
    /^(Too many messages \(max \d+\)|Request body too large|Message \d+ exceeds maximum length \(\d+ characters\))$/i.test(
      error,
    )
  ) {
    return {
      title: "Time for a fresh page.",
      description:
        "This chat has reached its size limit. Copy anything you'd like to keep, then start a new chat with a shorter message. Starting over clears this conversation.",
      recovery: "new-chat",
    };
  }
  if (error === "timeout") {
    return {
      title: "That took the scenic route.",
      description:
        "The reply took too long, so I stopped waiting. You can try again without retyping your question.",
      recovery: "retry",
    };
  }
  return {
    title: "A little plot twist.",
    description:
      "I couldn't finish that reply. Try again, or take the scenic route through Paul's resume.",
    recovery: "retry",
  };
}
