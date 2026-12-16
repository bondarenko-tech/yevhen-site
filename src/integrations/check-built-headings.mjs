import { readFile, readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseFrontmatter } from "@astrojs/markdown-remark";
import { slug } from "github-slugger";
import { parse } from "parse5";

const collections = ["produkte", "vergleiche", "verstehen", "ratgeber"];
const editorialPath = /^(empfehlungen\/[^/]+\/.+|(?:vergleiche|verstehen|ratgeber)\/.+)\/index\.html$/;
const normalize = value => value.replace(/[\s\u200b]+/g, " ").trim();
const attr = (node, name) => node.attrs?.find(attribute => attribute.name === name)?.value;

function text(node) {
  return node.nodeName === "#text" ? node.value : (node.childNodes ?? []).map(text).join("");
}

function checkProductToc(document, headings, errors) {
  const sections = headings.filter(({ node, level }) =>
    (level === 2 || level === 3) && attr(node, "id") && ancestor(node, "data-editorial-content"));
  const targets = sections.map(({ node, label }) => ({ id: attr(node, "id"), label }));
  targets.push({ id: "top", label: "Nach oben" });
  const counts = new Map();
  const menus = [];
  function ancestor(node, name) {
    for (let parent = node.parentNode; parent; parent = parent.parentNode) {
      if (attr(parent, name) !== undefined) return true;
    }
    return false;
  }
  function visit(node, links) {
    const id = attr(node, "id");
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
    if (attr(node, "data-product-toc") !== undefined) {
      links = [];
      menus.push(links);
    }
    if (links && node.tagName === "a") links.push(node);
    for (const child of node.childNodes ?? []) visit(child, links);
  }
  visit(document);
  if (menus.length !== (sections.length ? 2 : 1)) errors.push("missing or duplicate product navigation");
  for (const { id } of targets) {
    if (counts.get(id) !== 1) errors.push(`missing or ambiguous navigation target #${id}`);
  }
  for (const links of menus) {
    if (links.length !== targets.length || links.some((link, i) =>
      attr(link, "href") !== "#" + targets[i].id || normalize(text(link)) !== targets[i].label)) {
      errors.push("product navigation must match every anchored article H2/H3 in order, then #top");
    }
  }
}

export function inspectHeadings(html, expectedTitle, isProduct = false) {
  const headings = [];
  function collect(node, inMain = false) {
    const level = Number(/^h([1-6])$/.exec(node.tagName ?? "")?.[1]);
    if (level) headings.push({ node, level, inMain, label: normalize(text(node)) });
    for (const child of node.childNodes ?? []) collect(child, inMain || node.tagName === "main");
  }
  const document = parse(html);
  collect(document);

  const errors = [];
  if (isProduct) checkProductToc(document, headings, errors);
  const warnings = [];
  const primary = headings.filter(heading => heading.level === 1);
  if (primary.length !== 1) errors.push(`expected one H1, found ${primary.length}`);
  if (expectedTitle !== undefined && primary[0]?.label !== normalize(expectedTitle)) {
    errors.push("H1 differs from the editorial title");
  }
  const ids = new Set();
  const labels = new Set();
  let level = 0;
  for (const heading of headings) {
    const id = attr(heading.node, "id");
    if (id && ids.has(id)) errors.push(`duplicate heading ID #${id}`);
    if (id) ids.add(id);
    if (!heading.label) errors.push(`empty H${heading.level}`);
    if (!heading.inMain) continue;
    if (heading.level > level + 1) {
      errors.push(`heading level skips H${level} → H${heading.level}: ${heading.label}`);
    }
    level = heading.level;
    const label = heading.label.toLocaleLowerCase("de");
    if (label && labels.has(label)) warnings.push(`repeated heading text: ${heading.label}`);
    if (label) labels.add(label);
  }
  return { errors, warnings };
}

async function editorialTitles() {
  const titles = new Map();
  for (const collection of collections) {
    const source = fileURLToPath(new URL(`../content/${collection}/`, import.meta.url));
    const files = await readdir(source, { recursive: true, withFileTypes: true });
    for (const file of files) {
      if (!file.isFile()) continue;
      // Astro's content routes use the frontmatter slug or GitHub-style slugging of the file path.
      if (!/\.(md|mdx)$/.test(file.name)) continue;
      const path = join(file.parentPath, file.name);
      const { frontmatter } = parseFrontmatter(await readFile(path, "utf8"));
      const generatedSlug = relative(source, path).replace(/\.(md|mdx)$/, "")
        .split(/[\\/]/).map(segment => slug(segment)).join("/").replace(/\/index$/, "");
      const entry = frontmatter.slug ?? generatedSlug;
      const prefix = collection === "produkte" ? `empfehlungen/${frontmatter.kategorie}` : collection;
      titles.set(`${prefix}/${entry}/index.html`, frontmatter.title);
    }
  }
  return titles;
}

export default function checkBuiltHeadings() {
  return {
    name: "check-built-headings",
    hooks: {
      "astro:build:done": async ({ dir, logger }) => {
        const titles = await editorialTitles();
        const files = (await readdir(dir, { recursive: true })).map(file => file.replaceAll("\\", "/"))
          .filter(file => file.endsWith(".html")).sort();
        const errors = [];
        let warningPages = 0;
        for (const file of files) {
          const title = titles.get(file);
          if (editorialPath.test(file) && typeof title !== "string") {
            errors.push(`${file}: editorial title unavailable`);
          }
          const html = await readFile(new URL(file.split("/").map(encodeURIComponent).join("/"), dir), "utf8");
          const result = inspectHeadings(html, title, title !== undefined && file.startsWith("empfehlungen/"));
          for (const error of result.errors) errors.push(`${file}: ${error}`);
          if (result.warnings.length) {
            warningPages++;
            logger.warn(`${file}: ${result.warnings.join(" | ")}`);
          }
        }
        if (errors.length) throw new Error(`Heading checks failed:\n${errors.join("\n")}`);
        logger.info(`Verified ${files.length} HTML pages. Repeated heading text on ${warningPages} pages.`);
      },
    },
  };
}
