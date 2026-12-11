import assert from "node:assert/strict";
import { test } from "node:test";
import { createMarkdownProcessor } from "@astrojs/markdown-remark";
import { affiliateDisclosure, amazonStorefront, classifyAmazonLink } from "../lib/affiliate/amazon-links.mjs";
import { processAffiliatePage } from "./qualify-built-affiliate-links.mjs";

const short = "https://amzn.to/example";
const approved = new Set([short]);
const notice = `<p>${affiliateDisclosure}</p>`;
const page = body => `<main><article data-editorial-content>${body}</article></main>`;
const run = (html, file = "article/index.html") => processAffiliatePage(html, approved, file);

test("qualifies Markdown links, autolinks and table links without changing their targets", async () => {
  const renderer = await createMarkdownProcessor({ syntaxHighlight: false });
  const result = await renderer.render(
    `[Bei Amazon ansehen](https://link.amazon/example)\n\n${short}\n\n| Produkt |\n| --- |\n| [Angebot bei Amazon](${short}) |`,
  );
  const updated = run(page(notice + result.code));
  assert.deepEqual(updated.errors, []);
  assert.equal(updated.affiliates, 3);
  assert.equal(updated.changed, 3);
  assert.match(updated.html, /<td><a href="https:\/\/amzn\.to\/example" rel="sponsored">/);
  assert.doesNotMatch(updated.html, /target=|noreferrer/);
});

test("handles a computed href and existing raw HTML attributes without normalizing the URL", () => {
  const computed = new URL("https://www.amazon.de/dp/TEST?ref=one%2Ftwo&tag=fixture-21");
  const href = computed.href.replaceAll("&", "&amp;");
  const updated = run(page(notice +
    `<a href='${href}' target="_blank" rel="nofollow ugc noreferrer" aria-label="Angebot">Angebot</a>`));
  assert.deepEqual(updated.errors, []);
  assert.equal(updated.affiliates, 1);
  assert.ok(updated.html.includes(`href='${href}'`));
  assert.match(updated.html, /rel="nofollow ugc noreferrer sponsored noopener"/);
  assert.match(updated.html, /aria-label="Angebot"/);
  assert.equal(run(updated.html).changed, 0);
});

test("keeps ordinary Amazon, documentation, internal and imitation domains unchanged", () => {
  const addresses = [
    "https://www.amazon.de/dp/TEST", "https://example.net/docs?tag=fixture-21",
    "/empfehlungen/", "https://amzn.to.example.net/example",
    "https://amazon.de@evil.example/dp/TEST?tag=fixture-21",
  ];
  const html = page(addresses.map(href => `<a href="${href}">Bei Amazon ansehen</a>`).join(""));
  const result = run(html);
  assert.equal(result.html, html);
  assert.deepEqual(result.errors, []);
  assert.equal(result.affiliates, 0);
  assert.equal(classifyAmazonLink({ href: "https://amzn.to/unconfirmed", editorial: true }, approved), "review");
  const ambiguous = run(page('<a href="https://amzn.to/unconfirmed">Quelle</a>'));
  assert.equal(ambiguous.warnings.length, 1);
  assert.equal(ambiguous.changed, 0);
  assert.equal(run(page('<a href="https://amzn.to/unconfirmed">Datenblatt bei Amazon</a>')).changed, 0);
  assert.match(run(page('<a href="/quelle/" rel="sponsored">Quelle</a>')).errors[0], /Unexpected sponsored/);
});

test("rejects empty CTAs, late or hidden notices and adjacent duplicate notices", () => {
  const link = `<a href="${short}">Amazon</a>`;
  assert.match(run(page('<a href="">Bei Amazon ansehen</a>')).errors[0], /Empty Amazon/);
  assert.match(run(page(link + notice)).errors[0], /before the first/);
  assert.match(run(page(`<div hidden>${notice}</div>` + link)).errors[0], /before the first/);
  assert.match(run(page(notice + notice + link)).errors[0], /Adjacent duplicate/);
});

test("validates the separate home Storefront and its disclosure", () => {
  const link = `<a href="${amazonStorefront}" target="_blank" rel="nofollow sponsored noopener">Amazon Store</a>`;
  const result = run(page(notice + link), "index.html");
  assert.deepEqual(result.errors, []);
  assert.equal(result.affiliates, 0);
  assert.equal(result.storefronts, 1);
  assert.equal(result.changed, 0);
  assert.match(run(page(notice + link)).errors[0], /Storefront placement/);
  assert.match(run(page(link), "index.html").errors[0], /before the first/);
});
