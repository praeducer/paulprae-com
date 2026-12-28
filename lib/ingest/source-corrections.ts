/**
 * Verified factual corrections to stale exports. Keep these identity- and
 * phrase-scoped: Modular Earth's curated company record is authoritative for
 * its classification, but unrelated nonprofit work must remain untouched.
 * Source: data/sources/knowledge/career/companies.json (id: modular-earth).
 */
export function correctModularEarthDescription(identity: string, description: string): string {
  if (identity !== "Modular Earth") return description;
  return description.replace(
    /^(Modular Earth is a )?not-for-profit organization\b/i,
    (_match, prefix: string | undefined) =>
      prefix ? `${prefix}mission-driven company` : "Mission-driven company",
  );
}
