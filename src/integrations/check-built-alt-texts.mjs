import { readdir, readFile } from "node:fs/promises";
import { parse } from "parse5";

const children = node => node.childNodes ?? [];
const walk = node => [node, ...children(node).flatMap(walk)];
const attr = (node, name) => node.attrs?.find(attribute => attribute.name === name)?.value;
const normalize = value => (value ?? "").normalize("NFC").replace(/\s+/gu, " ").trim();
const folded = value => normalize(value).toLocaleLowerCase("de");
const hidden = node => attr(node, "hidden") !== undefined || attr(node, "aria-hidden") === "true" ||
  /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(attr(node, "style") ?? "") ||
  (attr(node, "class") ?? "").split(/\s+/).includes("hidden");

function text(node) {
  if (node.nodeName === "#text") return node.value;
  if (["style", "script", "template"].includes(node.tagName)) return "";
  return children(node).map(text).join("");
}

function accessibleContent(node, images = true) {
  if (hidden(node)) return "";
  if (node.nodeName === "#text") return node.value;
  if (node.tagName === "img") return images ? normalize(attr(node, "aria-label") || attr(node, "alt")) : "";
  if (node.tagName === "svg") {
    const title = children(node).find(child => child.tagName === "title");
    return images ? normalize(attr(node, "aria-label") || (title && text(title))) : "";
  }
  if (["script", "style", "template"].includes(node.tagName)) return "";
  return children(node).map(child => accessibleContent(child, images)).join(" ");
}

export function inspectAltTexts(html, productPage = false) {
  const nodes = walk(parse(html));
  const ids = new Map(nodes.flatMap(node => attr(node, "id") ? [[attr(node, "id"), node]] : []));
  const mainTitle = nodes.find(node => node.tagName === "h1");
  const pageTitle = nodes.find(node => node.tagName === "title");
  const titles = [mainTitle, pageTitle].filter(Boolean).map(node => folded(text(node)));
  const images = nodes.filter(node => node.tagName === "img");
  const errors = [];
  const warnings = [];
  const duplicates = new Set();
  let decorativeCount = 0;
  let legacyCount = 0;

  for (const image of images) {
    const src = attr(image, "src") ?? "(no src)";
    const alt = attr(image, "alt");
    const role = attr(image, "data-image-role");
    if (alt === undefined) {
      errors.push(`missing alt: ${src}`);
      continue;
    }
    if (!normalize(alt)) {
      if (attr(image, "role") === "img" || role === "editorial" || role === "legacy" ||
        !(role === "decorative" || hidden(image) || ["none", "presentation"].includes(attr(image, "role")))) {
        errors.push(`empty alt without a decorative role: ${src}`);
      } else {
        decorativeCount++;
      }
      continue;
    }
    if (role === "decorative") errors.push(`decorative image has a nonempty alt: ${src}`);
    if (role === "legacy") {
      legacyCount++;
      if (!productPage || folded(alt) !== titles[0]) errors.push(`invalid legacy alt marker: ${src}`);
    }

    const key = folded(alt);
    if (titles.includes(key)) {
      if (role === "legacy") warnings.push({ kind: "copies page title", src });
      else errors.push(`nonlegacy alt copies page title: ${src}`);
    }
    const basename = src.split(/[?#]/)[0].split("/").at(-1);
    if (/\.(?:png|jpe?g|webp|svg|gif|avif)$/i.test(key) ||
      (/[-_]/.test(key) && key === folded(basename?.replace(/\.[^.]+$/, "")))) {
      warnings.push({ kind: "looks like a filename", src });
    }
    if (duplicates.has(key)) warnings.push({ kind: "repeated alt on same page", src });
    duplicates.add(key);
    if (key.split(/\s+/).length >= 24 || /(.{6,})\s*[,|;]\s*\1/u.test(key)) {
      warnings.push({ kind: "possible keyword list or overlong alt", src });
    }
  }
  if (legacyCount > 1) errors.push("more than one legacy cover marker");

  let linkedImages = 0;
  for (const link of nodes.filter(node => node.tagName === "a" && attr(node, "href") !== undefined)) {
    if (!walk(link).some(node => node.tagName === "img" || node.tagName === "svg")) continue;
    linkedImages++;
    const refs = (attr(link, "aria-labelledby") ?? "").split(/\s+/).filter(Boolean);
    const reference = normalize(refs.map(id => ids.has(id) ? text(ids.get(id)) : "").join(" "));
    const explicit = reference || normalize(attr(link, "aria-label"));
    const name = explicit || normalize(accessibleContent(link)) || normalize(attr(link, "title"));
    if (!name) errors.push(`image link has no accessible name: ${attr(link, "href")}`);
    const linkText = folded(accessibleContent(link, false));
    if (!explicit && linkText) {
      for (const img of walk(link).filter(node => node.tagName === "img")) {
        const key = folded(attr(img, "alt"));
        if (key && linkText.includes(key)) warnings.push({ kind: "alt repeats link text", src: attr(img, "src") });
      }
    }
  }
  return { errors, warnings, images: images.length, decorativeCount, legacyCount, linkedImages };
}

export default function checkBuiltAltTexts() {
  return {
    name: "check-built-alt-texts",
    hooks: {
      "astro:build:done": async ({ dir, logger }) => {
        const files = (await readdir(dir, { recursive: true })).map(path => path.replaceAll("\\", "/"))
          .filter(path => path.endsWith(".html")).sort();
        const errors = [];
        const diagnostics = new Map();
        const totals = { images: 0, decorativeCount: 0, legacyCount: 0, linkedImages: 0 };
        for (const path of files) {
          const url = new URL(path.split("/").map(encodeURIComponent).join("/"), dir);
          const productPage = /^empfehlungen\/[^/]+\/[^/]+\/index\.html$/.test(path);
          const result = inspectAltTexts(await readFile(url, "utf8"), productPage);
          for (const k of Object.keys(totals)) totals[k] += result[k];
          for (const error of result.errors) errors.push(`${path}: ${error}`);
          for (const { kind, src } of result.warnings) {
            const record = diagnostics.get(kind) ?? { count: 0, examples: [] };
            record.count++;
            if (record.examples.length < 3) record.examples.push(`${path} (${src})`);
            diagnostics.set(kind, record);
          }
        }
        for (const [kind, { count, examples }] of diagnostics) {
          logger.warn(`${count} × ${kind}: ${examples.join("; ")}`);
        }
        if (errors.length) throw new Error(`Alt checks failed:\n${errors.join("\n")}`);
        logger.info(`Verified ${totals.images} images on ${files.length} HTML pages and ${totals.linkedImages} links with graphics; ${totals.decorativeCount} decorative images, ${totals.legacyCount} legacy cover texts.`);
      },
    },
  };
}
