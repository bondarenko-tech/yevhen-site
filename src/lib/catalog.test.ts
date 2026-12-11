import assert from "node:assert/strict";
import { test } from "node:test";
import { collectCatalogBrands } from "./catalog-brands";
import { byGermanTitle, byPublicationDate } from "./catalog-order";
import { inspectBrandCatalog } from "../integrations/check-built-catalog.mjs";

function permutations<T>(entries: T[]): T[][] {
  const shuffled = [...entries];
  let state = 931503;
  for (let i = shuffled.length - 1; i > 0; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return [entries, [...entries].reverse(), shuffled];
}

test("publication date, featured priority, missing dates and equal-date cutoffs", () => {
  const entries = [
    { id: "latest", data: { datePublished: "2026-03-10", datum: "2025-01-01" } },
    { id: "beta", data: { datum: "2026-03-09", featured: true } },
    { id: "alpha", data: { datePublished: "2026-02-31", datum: "2026-03-09", featured: true } },
    { id: "invalid", data: { datePublished: "2026-02-31", dateModified: "2026-04-01" } },
    { id: "missing", data: {} },
  ];
  for (const input of permutations(entries)) {
    assert.deepEqual(byPublicationDate(input).map(entry => entry.id), ["latest", "alpha", "beta", "invalid", "missing"]);
    assert.deepEqual(byPublicationDate(input).slice(0, 2).map(entry => entry.id), ["latest", "alpha"]);
    assert.deepEqual(byPublicationDate(input, { featuredFirst: true }).slice(0, 2).map(entry => entry.id), ["alpha", "beta"]);
  }
});

test("German alphabetic order and a stable identifier for collation ties", () => {
  const entries = [
    { id: "b", data: { title: "Äther" } },
    { id: "z", data: { title: "Zug" } },
    { id: "a", data: { title: "A\u0308ther" } },
  ];
  for (const input of permutations(entries)) {
    assert.deepEqual(byGermanTitle(input).map(entry => entry.id), ["a", "b", "z"]);
  }
});

test("approved case and punctuation variants preserve existing brand slugs and category membership", () => {
  const entries = [
    { data: { brand: "tado°", kategorie: "smart-home" } },
    { data: { brand: " Tado ", kategorie: "klima" } },
    { data: { brand: "AVM", kategorie: "netzwerk" } },
    { data: { brand: "Fritz", kategorie: "netzwerk" } },
    { data: { brand: "FRITZ!", kategorie: "netzwerk" } },
    { data: { brand: "De'Longhi", kategorie: "klima" } },
    { data: { brand: "De’Longhi", kategorie: "klima" } },
  ];
  for (const input of permutations(entries)) {
    const brands = collectCatalogBrands(input);
    assert.deepEqual(brands.map(({ slug, name }) => [slug, name]), [
      ["avm", "AVM"], ["de-longhi", "De’Longhi"], ["fritz", "FRITZ!"], ["tado", "tado°"],
    ]);
    assert.deepEqual(brands[3], { slug: "tado", name: "tado°", count: 2, categories: ["klima", "smart-home"] });
  }
});

test("unreviewed variants are detected for both new and already reviewed slugs", () => {
  assert.throws(() => collectCatalogBrands([{ data: { brand: "Example" } }, { data: { brand: "EXAMPLE" } }]), /example: EXAMPLE, Example/);
  assert.throws(() => collectCatalogBrands([{ data: { brand: "TADO" } }]), /tado: TADO/);
});

test("built catalog validation detects missing cards and mismatched ItemList order", () => {
  const schema = {
    "@type": "ItemList",
    url: "https://example.test/marken/test/",
    numberOfItems: 2,
    itemListElement: [
      { position: 1, url: "https://example.test/a/" },
      { position: 2, url: "https://example.test/b/" },
    ],
  };
  const ld = `<script type="application/ld+json">${JSON.stringify(schema)}</script>`;
  const card = (slug: string) => `<a data-brand-product href="/${slug}/">${slug}</a>`;
  assert.doesNotThrow(() => inspectBrandCatalog(ld + card("a") + card("b")));
  assert.throws(() => inspectBrandCatalog(ld + card("b") + card("a")), /positions differ/);
  assert.throws(() => inspectBrandCatalog(ld + card("a")), /same number/);
});
