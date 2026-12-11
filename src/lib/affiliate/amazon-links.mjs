export const affiliateDisclosure =
  "Anzeige / Affiliate-Link: Als Amazon-Partner verdiene ich an qualifizierten Verkäufen.";

export const amazonStorefront = "https://www.amazon.de/shop/bondarenkotec";

const shortHosts = new Set(["amzn.to", "link.amazon"]);
const retailHosts = new Set(["amazon.de", "www.amazon.de", "amazon.com", "www.amazon.com"]);
const commerceLabel =
  /\b(?:(?:bei |auf )?Amazon (?:ansehen|prüfen|kaufen|bestellen)|Amazon[- ](?:Angebot|Partnerlink))\b/i;

export function classifyAmazonLink({ href, label = "", editorial = false, explicit = false }, approved) {
  if (typeof href !== "string" || !/^https?:\/\//i.test(href)) return "other";
  if (!URL.canParse(href)) return "other";
  const url = new URL(href);
  if (url.username || url.password || url.port) return "other";
  if (href === amazonStorefront) return "storefront";
  if (retailHosts.has(url.hostname)) {
    const tags = url.searchParams.getAll("tag");
    if (tags.length === 1 && /^[a-z\d][a-z\d_-]*-\d{2}$/i.test(tags[0])) return "affiliate";
    return tags.length ? "review" : "reference";
  }
  if (!shortHosts.has(url.hostname)) return "other";
  if (url.pathname === "/") return "review";
  return approved.has(href) || explicit || (editorial && commerceLabel.test(label))
    ? "affiliate"
    : "review";
}

export function qualifyAffiliateRel(rel, target) {
  const tokens = new Set(rel.toLowerCase().split(/[\t\n\f\r ]+/).filter(Boolean));
  const additions = ["sponsored", ...(target.toLowerCase() === "_blank" ? ["noopener"] : [])]
    .filter(token => !tokens.has(token));
  return additions.length ? [rel.trim(), ...additions].filter(Boolean).join(" ") : rel;
}
