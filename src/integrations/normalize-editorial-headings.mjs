import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";

const contentDir = fileURLToPath(new URL("../content/", import.meta.url));
const legacy = JSON.parse(readFileSync(new URL("./legacy-mdx-headings.json", import.meta.url), "utf8"));
const legacyHeadingStyle = "font-size:2.25em;line-height:1.1111111;margin-top:0;margin-bottom:.8888889em;padding-top:0";

export default function normalizeEditorialHeadings() {
  return (tree, file) => {
    if (!file.path) return;
    const source = relative(contentDir, file.path).replaceAll("\\", "/");
    if (!/^(produkte|vergleiche|verstehen|ratgeber)\/.+\.mdx$/.test(source)) return;

    const headings = [];
    function collect(node) {
      if (node.type === "element" && /^h[1-6]$/.test(node.tagName)) headings.push(node);
      for (const child of node.children ?? []) collect(child);
    }
    collect(tree);

    const invalid = headings.filter(node => node.tagName === "h1");
    if (!invalid.length) return;
    if (invalid.length !== legacy[source]) {
      throw new Error(`${source}: unexpected MDX H1 count (${invalid.length}). Start article sections at H2.`);
    }

    // An introductory title precedes sibling H2 sections in the legacy articles.
    // The audited Powerline article instead uses consecutive H1 section headings.
    const intro = invalid.length === 1 && headings[0] === invalid[0] && headings[1]?.tagName === "h2";
    const flatSections = invalid.length > 1 && headings.length === invalid.length;
    if (!intro && !flatSections) {
      throw new Error(`${source}: ambiguous legacy heading structure. Review the section hierarchy.`);
    }
    // InfoPage overrides the standard prose heading weight.
    const weight = /^(vergleiche|verstehen)\//.test(source) ? 900 : 800;
    for (const heading of invalid) {
      heading.tagName = "h2";
      heading.properties ??= {};
      heading.properties.style = [heading.properties.style, legacyHeadingStyle, `font-weight:${weight}`]
        .filter(Boolean).join(";");
    }
    // Astro generates the same IDs from unchanged text and order, and exports the new depths.
  };
}
