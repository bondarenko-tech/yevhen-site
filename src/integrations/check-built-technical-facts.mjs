import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseFrontmatter } from "@astrojs/markdown-remark";
import { slug } from "github-slugger";
import { parse } from "parse5";
import { factKey } from "../lib/product-engine/technical-facts.mjs";

const attr = (node, name) => node.attrs?.find(attribute => attribute.name === name)?.value;
const children = node => node.childNodes ?? [];
const walk = node => [node, ...children(node).flatMap(walk)];
const rawText = node => node.nodeName === "#text" ? node.value : children(node).map(rawText).join("");
const text = node => rawText(node).replace(/\s+/gu, " ").trim();
const folded = value => value.replace(/\s+/gu, " ").trim().toLocaleLowerCase("de");

export function inspectTechnicalFacts(html, expected) {
  const nodes = walk(parse(html));
  const editorial = nodes.filter(node => attr(node, "data-editorial-content") !== undefined);
  const editorialNodes = editorial.flatMap(walk);
  const manual = new Set(editorialNodes);
  const errors = [];
  const warnings = [];
  if (editorial.length !== 1) errors.push("expected one editorial content wrapper");

  const ids = new Map();
  for (const node of nodes) {
    const id = attr(node, "id");
    if (id) ids.set(id, (ids.get(id) ?? 0) + 1);
  }

  function readBlock(marker, heading, wrapperTag, fieldTag) {
    const blocks = nodes.filter(node => attr(node, marker) !== undefined);
    if (blocks.length > 1) errors.push(`more than one automatic ${heading} block`);
    const headings = nodes.filter(node => /^h[1-6]$/.test(node.tagName ?? "") &&
      !manual.has(node) && text(node) === heading);
    if (headings.length !== (heading === "Auf einen Blick" || blocks.length ? 1 : 0)) {
      errors.push(`unexpected automatic ${heading} heading count`);
    }

    return blocks.flatMap(block => {
      const h2 = children(block).find(node => node.tagName === "h2");
      if (block.tagName !== wrapperTag || !h2 || !headings.includes(h2) || manual.has(block)) {
        errors.push(`invalid automatic ${heading} heading or wrapper`);
      }
      for (const node of walk(block)) {
        const id = attr(node, "id");
        if (id !== undefined && (!id || /\s/.test(id) || ids.get(id) !== 1)) {
          errors.push(`invalid or duplicate automatic anchor #${id}`);
        }
      }

      const containers = children(block).filter(node => node.tagName === "div");
      const rows = containers.flatMap(children).filter(node => node.tagName === "div");
      if (!rows.length) errors.push(`empty automatic ${heading} block`);
      return rows.flatMap(row => {
        const fields = children(row).filter(node => node.tagName).map(node => [node.tagName, text(node)]);
        if (fields.length !== 2 || fields.some(([tag, value]) => tag !== fieldTag || !value)) {
          errors.push(`invalid automatic ${heading} row`);
          return [];
        }
        return [factKey(fields[0][1], fields[1][1])];
      });
    });
  }

  const summary = readBlock("data-technical-summary", "Auf einen Blick", "aside", "div");
  const details = readBlock("data-technical-details", "Technische Daten", "section", "span");
  const expectedKeys = expected.map(({ label, value }) => factKey(label, value));
  const expectedSet = new Set(expectedKeys);
  if (JSON.stringify(summary) !== JSON.stringify(expectedKeys.slice(0, 5))) {
    errors.push("automatic summary differs from the first source pairs");
  }
  const rendered = new Set();
  for (const key of [...summary, ...details]) {
    if (rendered.has(key)) errors.push(`duplicate automatic pair ${key}`);
    if (!expectedSet.has(key)) errors.push(`unexpected automatic pair ${key}`);
    rendered.add(key);
  }
  for (const key of expectedSet) {
    if (!rendered.has(key)) errors.push(`missing source pair ${key}`);
  }

  for (const node of nodes.filter(node => node.tagName === "a")) {
    const href = attr(node, "href") ?? "";
    if (/^#technische[-_]daten|^#auf[-_]einen[-_]blick/i.test(href) && ids.get(href.slice(1)) !== 1) {
      errors.push(`invalid technical section link ${href}`);
    }
  }

  const manualValues = new Map();
  for (const row of editorialNodes.filter(node => node.tagName === "tr")) {
    const cells = children(row).filter(node => node.tagName);
    if (cells.length !== 2 || !cells.every(node => node.tagName === "td")) continue;
    const [label, value] = cells.map(text);
    if (!label || !value) continue;
    const key = folded(label);
    if (!manualValues.has(key)) manualValues.set(key, new Set());
    manualValues.get(key).add(value);
  }
  for (const { label, value } of expected) {
    for (const manualValue of manualValues.get(folded(label)) ?? []) {
      const kind = folded(value) === folded(manualValue) ? "possible repetition" : "different wording or value";
      warnings.push(`${kind}: ${JSON.stringify(label)} — frontmatter ${JSON.stringify(value)}, MDX ${JSON.stringify(manualValue)}`);
    }
  }
  return { errors, warnings };
}

async function sourceFacts() {
  const source = fileURLToPath(new URL("../content/produkte/", import.meta.url));
  const facts = new Map();
  for (const file of await readdir(source, { recursive: true, withFileTypes: true })) {
    if (!file.isFile() || !/\.(md|mdx)$/.test(file.name)) continue;
    const path = join(file.parentPath, file.name);
    const { frontmatter } = parseFrontmatter(await readFile(path, "utf8"));
    const generatedSlug = relative(source, path).replace(/\.(md|mdx)$/, "")
      .split(/[\\/]/).map(segment => slug(segment)).join("/").replace(/\/index$/, "");
    const route = `empfehlungen/${frontmatter.kategorie}/${frontmatter.slug ?? generatedSlug}/index.html`;
    const rows = (frontmatter.kurzfakten ?? []).filter(row => row?.label?.trim() && row?.value?.trim());
    facts.set(route, rows);
  }
  return facts;
}

export default function checkBuiltTechnicalFacts() {
  return {
    name: "check-built-technical-facts",
    hooks: {
      "astro:build:done": async ({ dir, logger }) => {
        const expected = await sourceFacts();
        const paths = (await readdir(dir, { recursive: true })).map(path => path.replaceAll("\\", "/"))
          .filter(path => /^empfehlungen\/[^/]+\/.+\/index\.html$/.test(path)).sort();
        const errors = [];
        let warningPages = 0;
        for (const path of paths) {
          if (!expected.has(path)) {
            errors.push(`/${path}: product source unavailable`);
            continue;
          }
          const route = `/${path.slice(0, -"index.html".length)}`;
          const url = new URL(path.split("/").map(encodeURIComponent).join("/"), dir);
          const result = inspectTechnicalFacts(await readFile(url, "utf8"), expected.get(path));
          for (const error of result.errors) errors.push(`${route}: ${error}`);
          if (result.warnings.length) {
            warningPages++;
            for (const warning of result.warnings) logger.warn(`${route}: ${warning}`);
          }
        }
        if (errors.length) throw new Error(`Technical facts checks failed:\n${errors.join("\n")}`);
        logger.info(`Verified ${paths.length} product pages; manual comparison warnings on ${warningPages} pages.`);
      },
    },
  };
}
