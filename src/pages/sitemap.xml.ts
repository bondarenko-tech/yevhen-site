import type { APIRoute } from "astro";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { getCollection } from "astro:content";
import { slugify as slugifyBrand } from "../lib/slugify";

export const prerender = true;

const SITE = "https://yevhenbondarenko.com";

const MIN_BRAND_PRODUCTS_FOR_INDEX = 1;

function normalizePath(path: string) {
  const clean = String(path || "")
    .split("?")[0]
    .split("#")[0]
    .trim();

  const withSlash = clean.startsWith("/") ? clean : `/${clean}`;

  return withSlash.endsWith("/") ? withSlash : `${withSlash}/`;
}

function fullUrl(path: string) {
  return `${SITE}${normalizePath(path)}`;
}

function safeDate(input?: string | Date) {
  if (!input) return undefined;

  const d = new Date(input);

  if (Number.isNaN(d.getTime())) return undefined;

  return d.toISOString().split("T")[0];
}

function escapeXml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function shouldSkip(path: string) {
  const p = normalizePath(path);

  return (
    p.startsWith("/video/") ||
    p.startsWith("/shorts/") ||
    p.startsWith("/tests/") ||
    p.startsWith("/kategorien/") ||
    p.includes(".astro") ||
    p.includes("?") ||
    p.includes("#") ||
    p.includes("undefined") ||
    p.includes("null")
  );
}

function hasEnoughContent(entry: any) {
  return Boolean(entry.body?.trim());

}

function getEntryDate(entry: any) {
  return safeDate(
    entry.data?.dateModified ??
      entry.data?.datum ??
      entry.data?.datePublished
  );
}

function newerDate(a?: string, b?: string) {
  if (!a) return b;
  if (!b) return a;

  return new Date(a).getTime() >= new Date(b).getTime() ? a : b;
}

function getSlug(entry: any) {
  return String(entry.id || "")
    .replace(/\.mdx?$/, "")
    .trim();
}

function getEntryPath(entry: any, fallbackBase: string) {
  // Ratgeber verwendet die ID ohne Dateiendung. Vergleiche und Verstehen
  // verwenden dagegen entry.slug entsprechend ihren Astro-Routen.
  return normalizePath(`${fallbackBase}/${getSlug(entry)}/`);
}

// Cloudflare Pages uses public/_redirects. Read the same rules during prerendering
// so exact redirect sources cannot be advertised as canonical sitemap URLs.
async function getRedirectSources(): Promise<Set<string>> {
  const text = await readFile(resolve(process.cwd(), "public", "_redirects"), "utf8");
  const sources = new Set<string>();

  for (const line of text.split(/\r?\n/)) {
    const rule = line.trim();
    if (!rule || rule.startsWith("#")) continue;

    const [source, destination, status] = rule.split(/\s+/);
    if (!source || !destination) continue;
    if (!/^(301|302|303|307|308)$/.test(status ?? "")) continue;

    // Match literal paths only. Do not normalize the trailing slash:
    // /links and /links/ can have different redirect behavior.
    if (!source.startsWith("/") || source.startsWith("//") || /[*:?#]/.test(source)) continue;
    sources.add(source);
  }

  return sources;
}

export const GET: APIRoute = async () => {
  const redirectSources = await getRedirectSources();
  const produkte = await getCollection("produkte");
  const verstehen = await getCollection("verstehen");
  const vergleiche = await getCollection("vergleiche");
  const ratgeber = await getCollection("ratgeber");

  const seen = new Set<string>();
  const urls: string[] = [];

  function push(path: string, lastmod?: string, priority = "0.8") {
    const normalizedPath = normalizePath(path);

    if (shouldSkip(normalizedPath)) return;
    if (redirectSources.has(normalizedPath)) return;

    const loc = fullUrl(normalizedPath);

    if (seen.has(loc)) return;

    seen.add(loc);

    urls.push(`  <url>
    <loc>${escapeXml(loc)}</loc>${
      lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : ""
    }
    <changefreq>weekly</changefreq>
    <priority>${priority}</priority>
  </url>`);
  }

  /*
   * Hauptseiten
   */

  push("/", undefined, "1.0");
  push("/empfehlungen/", undefined, "0.9");
  push("/vergleiche/", undefined, "0.9");
  push("/verstehen/", undefined, "0.9");
  push("/ratgeber/", undefined, "0.8");
  push("/marken/", undefined, "0.7");
  push("/links/", undefined, "0.8");
  push("/links/alle/", undefined, "0.7");
  push("/impressum/", undefined, "0.3");
  push("/datenschutzerklaerung/", undefined, "0.3");
  push("/transparenz/", undefined, "0.4");
  push("/kontakt/", undefined, "0.4");
  push("/ueber-uns/", undefined, "0.4");

  /*
   * Produktkategorien
   *
   * Bestehende Regel bleibt erhalten:
   * Nur ausreichend umfangreiche Produktseiten werden gezählt.
   */

  const categoryMap = new Map<
    string,
    {
      count: number;
      lastmod?: string;
    }
  >();

  for (const entry of produkte) {
    const category = entry.data?.kategorie;

    if (!category || typeof category !== "string") continue;
    if (!hasEnoughContent(entry)) continue;

    const current = categoryMap.get(category) ?? {
      count: 0,
    };

    current.count += 1;

    current.lastmod = newerDate(
      current.lastmod,
      getEntryDate(entry)
    );

    categoryMap.set(category, current);
  }

  for (const [category, item] of categoryMap.entries()) {
    if (item.count >= 1) {
      push(
        `/empfehlungen/${category}/`,
        item.lastmod,
        "0.7"
      );
    }
  }

  const brandMap = new Map<
    string,
    {
      count: number;
      lastmod?: string;
    }
  >();

  const brandCategoryMap = new Map<
    string,
    {
      path: string;
      count: number;
      lastmod?: string;
    }
  >();

  for (const entry of produkte) {
    const brand = entry.data?.brand;
    const category = entry.data?.kategorie;

    if (!brand || typeof brand !== "string") continue;
    if (!category || typeof category !== "string") continue;

    const brandName = brand.trim();
    const categoryName = category.trim();

    if (!brandName || !categoryName) continue;

    const brandSlug = slugifyBrand(brandName);

    if (!brandSlug) continue;

    const entryDate = getEntryDate(entry);

    /*
     * Marke zählen
     */

    const brandItem = brandMap.get(brandSlug) ?? {
      count: 0,
    };

    brandItem.count += 1;

    brandItem.lastmod = newerDate(
      brandItem.lastmod,
      entryDate
    );

    brandMap.set(brandSlug, brandItem);

    /*
     * Marke + Kategorie zählen
     */

    const key = `${brandSlug}|${categoryName}`;

    const categoryItem = brandCategoryMap.get(key) ?? {
      path: `/marken/${brandSlug}/${categoryName}/`,
      count: 0,
    };

    categoryItem.count += 1;

    categoryItem.lastmod = newerDate(
      categoryItem.lastmod,
      entryDate
    );

    brandCategoryMap.set(key, categoryItem);
  }

  /*
   * Nur indexierbare Markenseiten in Sitemap
   */

  for (const [brandSlug, item] of brandMap.entries()) {
    if (item.count >= MIN_BRAND_PRODUCTS_FOR_INDEX) {
      push(
        `/marken/${brandSlug}/`,
        item.lastmod,
        "0.5"
      );
    }
  }

  /*
   * Nur indexierbare Marke-Kategorie-Seiten in Sitemap
   */

  for (const item of brandCategoryMap.values()) {
    if (item.count >= MIN_BRAND_PRODUCTS_FOR_INDEX) {
      push(
        item.path,
        item.lastmod,
        "0.4"
      );
    }
  }

  /*
   * Verstehen
   */

  for (const entry of verstehen) {
    if (!hasEnoughContent(entry)) continue;

    push(
      `/verstehen/${entry.slug}/`,
      getEntryDate(entry),
      "0.7"
    );
  }

  /*
   * Vergleiche
   */

  for (const entry of vergleiche) {
    if (!hasEnoughContent(entry)) continue;

    push(
      `/vergleiche/${entry.slug}/`,
      getEntryDate(entry),
      "0.8"
    );
  }

  /*
   * Ratgeber
   */

  for (const entry of ratgeber) {
    if (!hasEnoughContent(entry)) continue;

    push(
      getEntryPath(entry, "/ratgeber"),
      getEntryDate(entry),
      "0.8"
    );
  }


  for (const entry of produkte) {
    const category = entry.data?.kategorie;

    if (!category || typeof category !== "string") continue;
    if (!hasEnoughContent(entry)) continue;

    const path = `/empfehlungen/${category}/${getSlug(entry)}/`;

    push(
      path,
      getEntryDate(entry),
      "0.6"
    );
  }

  /*
   * XML
   */

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join("\n")}
</urlset>`;

  return new Response(xml.trim(), {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
};