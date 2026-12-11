import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseFrontmatter } from "@astrojs/markdown-remark";
import { slug } from "github-slugger";
import { parse } from "parse5";
import { resolveSeoFields } from "../lib/seo/fields.mjs";

const collections = ["produkte", "vergleiche", "verstehen", "ratgeber"];
const editorialPath = /^(empfehlungen\/[^/]+\/.+|(?:vergleiche|verstehen|ratgeber)\/.+)\/index\.html$/;
const flat = node => [node, ...(node.childNodes ?? []).flatMap(flat)];
const attr = (node, key) => node.attrs?.find(attribute => attribute.name === key)?.value;
const text = node => flat(node).filter(child => child.nodeName === "#text").map(child => child.value).join("");

export function inspectSeo(html, expected, expectArticle = false) {
  const nodes = flat(parse(html));
  const errors = [];
  function one(label, values) {
    if (values.length !== 1 || !values[0]?.trim()) {
      errors.push(`expected one nonempty ${label}`);
      return undefined;
    }
    return values[0];
  }
  const title = one("HTML title", nodes.filter(node => node.tagName === "title").map(text));
  function meta(attribute, key) {
    return one(key, nodes.filter(node => node.tagName === "meta" && attr(node, attribute) === key)
      .map(node => attr(node, "content")));
  }
  const description = meta("name", "description");
  function equal(label, actual, value) {
    if (actual !== value) errors.push(`${label} differs from the expected SEO field`);
  }
  equal("og:title", meta("property", "og:title"), title);
  equal("og:description", meta("property", "og:description"), description);
  equal("twitter:title", meta("name", "twitter:title"), title);
  equal("twitter:description", meta("name", "twitter:description"), description);

  const graph = nodes.filter(node => node.tagName === "script" && attr(node, "type") === "application/ld+json")
    .flatMap(node => {
      const json = JSON.parse(text(node));
      return json["@graph"] ?? [json];
    });
  const pages = graph.filter(node => node["@type"] === "WebPage");
  if (pages.length !== 1) errors.push("expected one WebPage in JSON-LD");
  for (const page of pages) {
    equal("WebPage.name", page.name, title);
    equal("WebPage.description", page.description, description);
  }
  if (expectArticle) {
    const articles = graph.filter(node => node["@type"] === "Article");
    if (articles.length !== 1) errors.push("expected one editorial Article in JSON-LD");
    for (const article of articles) {
      equal("Article.headline", article.headline, title);
      equal("Article.description", article.description, description);
    }
  }
  if (expected) {
    equal("HTML title against the editorial source", title, expected.title);
    equal("Description against the editorial source or fallback", description, expected.description);
  }
  return errors;
}

async function editorialSeo() {
  const entries = new Map();
  for (const collection of collections) {
    const root = fileURLToPath(new URL(`../content/${collection}/`, import.meta.url));
    for (const file of await readdir(root, { recursive: true, withFileTypes: true })) {
      if (!file.isFile() || !/\.(md|mdx)$/.test(file.name)) continue;
      const path = join(file.parentPath, file.name);
      const { frontmatter } = parseFrontmatter(await readFile(path, "utf8"));
      const generatedSlug = relative(root, path).replace(/\.(md|mdx)$/, "")
        .split(/[\\/]/).map(segment => slug(segment)).join("/").replace(/\/index$/, "");
      const entry = frontmatter.slug ?? generatedSlug;
      const prefix = collection === "produkte" ? `empfehlungen/${frontmatter.kategorie}` : collection;
      const { title } = frontmatter;
      // Reconstruct the route input from source, independently of the generated HTML.
      const product = collection === "produkte";
      const fallback = collection === "vergleiche"
        ? `${title} verständlich erklärt mit klarer Einordnung und passenden Empfehlungen.`
        : collection === "ratgeber"
          ? "Technik einfach erklärt: verständlicher Ratgeber mit praktischer Einordnung."
          : undefined;
      const description = product
        ? frontmatter.description?.trim() || frontmatter.teaser?.trim() || title.trim()
        : frontmatter.description ?? fallback;
      entries.set(`${prefix}/${entry}/index.html`, resolveSeoFields({ title, description }));
    }
  }
  return entries;
}

export default function checkBuiltSeo() {
  return {
    name: "check-built-seo",
    hooks: {
      "astro:build:done": async ({ dir, logger }) => {
        const source = await editorialSeo();
        const files = (await readdir(dir, { recursive: true })).map(file => file.replaceAll("\\", "/"))
          .filter(file => file.endsWith(".html")).sort();
        const errors = [];
        let editorialCount = 0;
        for (const file of files) {
          const expected = source.get(file);
          if (expected) editorialCount++;
          if (editorialPath.test(file) && !expected) errors.push(`${file}: editorial source unavailable`);
          const url = new URL(file.split("/").map(encodeURIComponent).join("/"), dir);
          const html = await readFile(url, "utf8");
          for (const error of inspectSeo(html, expected, /^vergleiche\/[^/]+\/index\.html$/.test(file))) {
            errors.push(`${file}: ${error}`);
          }
        }
        if (errors.length) throw new Error(`SEO metadata check failed:\n${errors.join("\n")}`);
        logger.info(`Verified ${files.length} HTML pages, including ${editorialCount} matches against editorial sources.`);
      },
    },
  };
}
