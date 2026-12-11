import { readdir, readFile } from "node:fs/promises";
import { parse } from "parse5";

const attr = (node, name) => node.attrs?.find(attribute => attribute.name === name)?.value;
const roles = node => (attr(node, "role") ?? "").trim().split(/\s+/);
const isMain = node => node.tagName === "main" || roles(node).includes("main");
const textContent = node => node.value ?? (node.childNodes ?? []).map(textContent).join("");
const hides = node =>
  attr(node, "hidden") !== undefined || attr(node, "inert") !== undefined ||
  attr(node, "aria-hidden") === "true" ||
  /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))\s*(?:!important\s*)?(?:;|$)/i
    .test(attr(node, "style") ?? "") ||
  (attr(node, "class") ?? "").split(/\s+/).includes("hidden");

export function inspectMain(html) {
  const errors = [];
  const ids = new Map();
  const landmarks = [];
  const skipLinks = [];

  function collect(node, parentMain, hidden) {
    const main = isMain(node);
    const notVisible = hidden || hides(node);
    if (main) {
      if (parentMain) errors.push("nested main landmark");
      landmarks.push({ node, visible: !notVisible && (attr(node, "role") === undefined || roles(node).includes("main")) });
    }

    const id = attr(node, "id");
    if (id !== undefined) {
      const matches = ids.get(id) ?? [];
      matches.push({ node, main: main ? node : parentMain, visible: !notVisible });
      ids.set(id, matches);
    }
    if (node.tagName === "a" && (
      attr(node, "data-skip-link") !== undefined || attr(node, "id") === "skip-link" ||
      (attr(node, "class") ?? "").split(/\s+/).includes("skip-link")
    )) skipLinks.push({ node, visible: !notVisible });

    for (const child of node.childNodes ?? []) {
      collect(child, main ? node : parentMain, notVisible);
    }
  }
  collect(parse(html), undefined, false);

  const visible = landmarks.filter(landmark => landmark.visible);
  if (visible.length !== 1 || visible[0].node.tagName !== "main") {
    errors.push(`expected one visible native main landmark, found ${visible.length}`);
  }
  const main = visible[0]?.node;
  if (!main || attr(main, "id") !== "main-content" || attr(main, "tabindex") !== "-1") {
    errors.push('main must have id="main-content" and tabindex="-1"');
  }

  for (const { node } of landmarks) {
    const id = attr(node, "id");
    if (id !== undefined && (!id || /\s/.test(id) || ids.get(id)?.length !== 1)) {
      errors.push(`invalid or duplicate main ID "${id}"`);
    }
    for (const name of ["aria-labelledby", "aria-describedby"]) {
      for (const ref of (attr(node, name) ?? "").split(/\s+/).filter(Boolean)) {
        if (ids.get(ref)?.length !== 1) errors.push(`${name} must reference a unique ID: "${ref}"`);
      }
    }
  }

  if (skipLinks.length !== 1) {
    errors.push(`expected one skip link, found ${skipLinks.length}`);
  }
  for (const { node: link, visible: linkVisible } of skipLinks) {
    const href = attr(link, "href") ?? "";
    if (!linkVisible || attr(link, "data-skip-link") === undefined || href !== "#main-content" ||
        attr(link, "tabindex") === "-1" || textContent(link).trim() !== "Zum Hauptinhalt springen") {
      errors.push("expected a focusable, marked skip link to main-content with the German label");
    }
    let target;
    if (href.startsWith("#") && href.length > 1) {
      try {
        target = ids.get(decodeURIComponent(href.slice(1)));
      } catch {
        // A malformed fragment cannot identify a target.
      }
    }
    if (target?.length !== 1 || !target[0].visible || target[0].main !== visible[0]?.node) {
      errors.push(`skip link must target a unique visible ID in main: "${href}"`);
    }
  }
  return errors;
}

export default function checkBuiltMain() {
  return {
    name: "check-built-main",
    hooks: {
      "astro:build:done": async ({ dir, logger }) => {
        const files = (await readdir(dir, { recursive: true }))
          .map(file => file.replaceAll("\\", "/")).filter(file => file.endsWith(".html")).sort();
        const errors = [];
        for (const file of files) {
          const path = file.split("/").map(encodeURIComponent).join("/");
          const html = await readFile(new URL(path, dir), "utf8");
          for (const error of inspectMain(html)) errors.push(`${file}: ${error}`);
        }
        if (errors.length) throw new Error(`Main landmark checks failed:\n${errors.join("\n")}`);
        logger.info(`Verified main landmarks on ${files.length} HTML pages.`);
      },
    },
  };
}
