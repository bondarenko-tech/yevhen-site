import { readdir, readFile } from "node:fs/promises";
import { parse } from "parse5";

const attr = (node, name) => node.attrs?.find(attribute => attribute.name === name)?.value;

function visit(node, callback) {
  callback(node);
  for (const child of node.childNodes ?? []) visit(child, callback);
}

export function inspectBrandCatalog(html) {
  const cards = [];
  const lists = [];
  visit(parse(html), node => {
    if (node.tagName === "a" && attr(node, "data-brand-product") !== undefined) {
      cards.push(attr(node, "href"));
    }
    if (node.tagName === "script" && attr(node, "type") === "application/ld+json") {
      const schema = JSON.parse(node.childNodes.map(child => child.value).join(""));
      if (schema["@type"] === "ItemList") lists.push(schema);
    }
  });

  if (lists.length !== 1 || !cards.length || lists[0].numberOfItems !== cards.length ||
    lists[0].itemListElement.length !== cards.length) {
    throw new Error("expected one ItemList with the same number of entries as visible product cards");
  }
  const list = lists[0];
  if (cards.some((href, index) => {
    const item = list.itemListElement[index];
    return item.position !== index + 1 || item.url !== new URL(href, list.url).href;
  })) throw new Error("visible product cards and ItemList URLs or positions differ");
}

export default function checkBuiltCatalog() {
  return {
    name: "check-built-catalog",
    hooks: {
      "astro:build:done": async ({ dir, logger }) => {
        const files = (await readdir(dir, { recursive: true }))
          .map(file => file.replaceAll("\\", "/"));
        const pages = new Set(files.filter(file => file.endsWith(".html")));
        const brandPages = [...pages].filter(file => /^marken\/(?:[^/]+\/){1,2}index\.html$/.test(file));
        if (!brandPages.length) throw new Error("No brand catalog routes were generated");

        const linkedBrands = new Set();
        visit(parse(await readFile(new URL("marken/index.html", dir), "utf8")), node => {
          const href = attr(node, "href");
          if (node.tagName === "a" && /^\/marken\/[^/]+\/$/.test(href ?? "")) {
            linkedBrands.add(`${href.slice(1)}index.html`);
          }
        });
        const brandRoots = brandPages.filter(file => file.split("/").length === 3);
        if (linkedBrands.size !== brandRoots.length || brandRoots.some(file => !linkedBrands.has(file))) {
          throw new Error("Brand directory links and generated brand routes differ");
        }

        for (const file of brandPages) {
          try {
            inspectBrandCatalog(await readFile(new URL(file, dir), "utf8"));
          } catch (error) {
            throw new Error(`${file}: ${error.message}`, { cause: error });
          }
        }

        for (const file of ["sitemap.xml", "image-sitemap.xml"]) {
          const xml = await readFile(new URL(file, dir), "utf8");
          const rows = [...xml.matchAll(/<url>[\s\S]*?<\/url>/g)].map(match => match[0]);
          if (!rows.length || rows.some((row, i) => i > 0 && rows[i - 1] >= row)) {
            throw new Error(`${file}: expected unique URL records in stable order`);
          }
        }
        logger.info(`Verified ${brandPages.length} brand routes, their cards and ItemList, and both XML maps.`);
      },
    },
  };
}
