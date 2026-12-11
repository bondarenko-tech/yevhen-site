import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseFrontmatter } from "@astrojs/markdown-remark";
import { parse } from "parse5";
import {
  affiliateDisclosure, classifyAmazonLink, qualifyAffiliateRel,
} from "../lib/affiliate/amazon-links.mjs";

const collections = ["produkte", "vergleiche", "verstehen", "ratgeber"];
const attr = (node, key) => node.attrs?.find(attribute => attribute.name === key)?.value;
const walk = node => [node, ...(node.childNodes ?? []).flatMap(walk)];
const text = node => walk(node).filter(child => child.nodeName === "#text")
  .map(child => child.value).join(" ").replace(/\s+/gu, " ").trim();
const tokens = rel => rel.toLowerCase().split(/[\t\n\f\r ]+/).filter(Boolean);
const escape = value => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
const hasAncestor = (node, predicate) =>
  Boolean(node && (predicate(node) || hasAncestor(node.parentNode, predicate)));
const isHidden = node => attr(node, "hidden") !== undefined || attr(node, "aria-hidden") === "true" ||
  /(?:^|\s)(?:hidden|invisible|sr-only)(?:\s|$)/.test(attr(node, "class") ?? "") ||
  /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(attr(node, "style") ?? "") ||
  (node.tagName === "details" && attr(node, "open") === undefined);

async function confirmedDestinations() {
  const destinations = new Set();
  for (const collection of collections) {
    const root = new URL(`../content/${collection}/`, import.meta.url);
    for (const file of await readdir(root, { recursive: true, withFileTypes: true })) {
      if (!file.isFile() || !/\.mdx?$/.test(file.name)) continue;
      const { frontmatter } = parseFrontmatter(await readFile(join(file.parentPath, file.name), "utf8"));
      if (typeof frontmatter.linkExtern === "string") destinations.add(frontmatter.linkExtern.trim());
    }
  }
  return destinations;
}

function readPage(html, approved) {
  const nodes = walk(parse(html, { sourceCodeLocationInfo: true }));
  const links = nodes.filter(node => node.tagName === "a" && node.sourceCodeLocation)
    .map(node => {
      const href = attr(node, "href");
      const rel = attr(node, "rel") ?? "";
      const label = text(node);
      const editorial = hasAncestor(node, ancestor => attr(ancestor, "data-editorial-content") !== undefined ||
        /(?:^|\s)prose(?:\s|$)/.test(attr(ancestor, "class") ?? ""));
      const kind = classifyAmazonLink({
        href, label, editorial, explicit: attr(node, "data-amazon-affiliate") !== undefined ||
          (editorial && tokens(rel).includes("sponsored")),
      }, approved);
      return { node, href, rel, label, kind, target: attr(node, "target") ?? "" };
    });
  const notices = nodes.filter(node => ["p", "aside", "small"].includes(node.tagName) &&
    node.sourceCodeLocation && text(node).includes(affiliateDisclosure) &&
    hasAncestor(node, ancestor => ancestor.tagName === "main") && !hasAncestor(node, isHidden));
  return { links, notices };
}

export function processAffiliatePage(html, approved, file) {
  const original = readPage(html, approved);
  const patches = [];
  for (const { node, kind, rel, target } of original.links) {
    if (kind !== "affiliate") continue;
    const updated = qualifyAffiliateRel(rel, target);
    if (rel === updated) continue;
    const location = node.sourceCodeLocation;
    const existing = location.attrs?.rel;
    const start = existing?.startOffset ?? location.startTag.endOffset - 1;
    const end = existing?.endOffset ?? start;
    patches.push({ start, end, value: `${existing ? "" : " "}rel="${escape(updated)}"` });
  }
  for (const { start, end, value } of patches.sort((a, b) => b.start - a.start)) {
    html = html.slice(0, start) + value + html.slice(end);
  }

  const result = patches.length ? readPage(html, approved) : original;
  const errors = [];
  const warnings = [];
  if (original.links.length !== result.links.length) errors.push("Rendered link count changed");
  let first = Infinity;
  let affiliates = 0;
  let storefronts = 0;
  for (const [index, link] of result.links.entries()) {
    const before = original.links[index];
    const { node, href, rel, target, label, kind } = link;
    const relTokens = tokens(rel);
    const untouched = a => a?.attrs.filter(attribute => attribute.name !== "rel");
    if (!before || JSON.stringify(untouched(before.node)) !== JSON.stringify(untouched(node)) ||
        tokens(before.rel).some(value => !relTokens.includes(value)) ||
        tokens(before.rel).includes("noreferrer") !== relTokens.includes("noreferrer")) {
      errors.push("Existing link attributes changed");
    }
    if (!href?.trim() && (/\bAmazon\b/i.test(label) || relTokens.includes("sponsored"))) {
      errors.push("Empty Amazon call to action");
    }
    if (kind === "review") {
      warnings.push(`Review unconfirmed Amazon URL: ${href}`);
      continue;
    }
    if (kind !== "affiliate" && kind !== "storefront") {
      if (relTokens.includes("sponsored")) errors.push(`Unexpected sponsored link: ${href}`);
      continue;
    }
    if (kind === "storefront") {
      storefronts++;
      if (file !== "index.html" || storefronts > 1) errors.push("Unexpected Amazon Storefront placement");
    } else {
      affiliates++;
    }
    first = Math.min(first, node.sourceCodeLocation.startOffset);
    if (!relTokens.includes("sponsored")) errors.push(`Missing sponsored: ${href}`);
    if (target.toLowerCase() === "_blank" && !relTokens.includes("noopener")) {
      errors.push(`Missing noopener: ${href}`);
    }
  }
  if (first < Infinity && !result.notices.some(node => node.sourceCodeLocation.endOffset <= first)) {
    errors.push("Visible affiliate disclosure required before the first Amazon link");
  }
  for (const notice of result.notices) {
    const siblings = notice.parentNode.childNodes.filter(node => node.tagName);
    if (result.notices.includes(siblings[siblings.indexOf(notice) - 1])) {
      errors.push("Adjacent duplicate affiliate disclosures");
    }
  }
  return { html, changed: patches.length, affiliates, storefronts, errors, warnings };
}

export default function qualifyBuiltAffiliateLinks() {
  return {
    name: "qualify-built-affiliate-links",
    hooks: {
      "astro:build:done": async ({ dir, logger }) => {
        const approved = await confirmedDestinations();
        const files = (await readdir(dir, { recursive: true })).map(file => file.replaceAll("\\", "/"))
          .filter(file => file.endsWith(".html")).sort();
        const errors = [];
        const output = [];
        let affiliates = 0;
        let storefronts = 0;
        let adjusted = 0;
        for (const file of files) {
          const url = new URL(file.split("/").map(encodeURIComponent).join("/"), dir);
          const result = processAffiliatePage(await readFile(url, "utf8"), approved, file);
          errors.push(...result.errors.map(error => `${file}: ${error}`));
          for (const warning of result.warnings) logger.warn(`${file}: ${warning}`);
          affiliates += result.affiliates;
          storefronts += result.storefronts;
          adjusted += result.changed;
          if (result.changed) output.push({ url, html: result.html });
        }
        if (errors.length) throw new Error(`Affiliate link check failed:\n${errors.join("\n")}`);
        if (storefronts !== 1) throw new Error("Expected one Amazon Storefront link on the homepage");
        for (const { url, html } of output) await writeFile(url, html);
        logger.info(`Verified ${files.length} pages, ${affiliates} affiliate links and ${storefronts} Storefront link. Updated rel on ${adjusted} links.`);
      },
    },
  };
}
