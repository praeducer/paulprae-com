import { describe, it, expect } from "vitest";
import { slugify, externalLinkProps, chatErrorMessage } from "../lib/ui-utils";

describe("slugify", () => {
  it("converts basic text to lowercase slug", () => {
    expect(slugify("Professional Experience")).toBe("professional-experience");
  });

  it("handles special characters", () => {
    expect(slugify("Skills & Technologies")).toBe("skills-technologies");
  });

  it("collapses multiple non-alphanumeric characters into single hyphen", () => {
    expect(slugify("Education --- Certifications")).toBe("education-certifications");
  });

  it("strips leading and trailing hyphens", () => {
    expect(slugify("---hello---")).toBe("hello");
  });

  it("handles single word", () => {
    expect(slugify("Summary")).toBe("summary");
  });

  it("returns empty string for empty input", () => {
    expect(slugify("")).toBe("");
  });

  it("handles numbers", () => {
    expect(slugify("Phase 2 Planning")).toBe("phase-2-planning");
  });

  it("handles all-special-characters input", () => {
    expect(slugify("@#$%")).toBe("");
  });
});

describe("externalLinkProps", () => {
  it("returns target and rel for http URLs", () => {
    expect(externalLinkProps("https://example.com")).toEqual({
      target: "_blank",
      rel: "noopener noreferrer",
    });
  });

  it("returns target and rel for http (non-TLS) URLs", () => {
    expect(externalLinkProps("http://example.com")).toEqual({
      target: "_blank",
      rel: "noopener noreferrer",
    });
  });

  it("returns empty object for internal paths", () => {
    expect(externalLinkProps("/resume")).toEqual({});
  });

  it("returns empty object for undefined", () => {
    expect(externalLinkProps(undefined)).toEqual({});
  });

  it("returns empty object for anchor links", () => {
    expect(externalLinkProps("#section")).toEqual({});
  });
});

describe("chatErrorMessage", () => {
  it.each([
    "Too many requests. Please try again in a minute.",
    "The AI service is rate limited. Please try again in a moment.",
  ])("asks the visitor to wait for: %s", (error) => {
    expect(chatErrorMessage(error)).toMatch(/too many requests.*wait a moment/i);
  });

  it.each([
    "Too many messages (max 50)",
    "Request body too large",
    "Message 2 exceeds maximum length (4000 characters)",
  ])("suggests a new chat for: %s", (error) => {
    expect(chatErrorMessage(error)).toMatch(/refresh the page/i);
  });

  it.each(["Failed to fetch", "<html>502 Bad Gateway</html>", ""])(
    "falls back to a general message for: %s",
    (error) => {
      expect(chatErrorMessage(error)).toBe("Something went wrong — please try again.");
    },
  );
});
