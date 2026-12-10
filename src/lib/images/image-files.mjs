import { readdir, realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { isAbsolute, relative, resolve, sep } from "node:path";

const require = createRequire(import.meta.url);
// Use the Sharp installation belonging to Astro's default image service.
export const sharp = createRequire(require.resolve("astro/package.json"))("sharp");

export function localImagePath(url, root) {
  if (!url.startsWith("/") || url.startsWith("//") || /[?#\\]/.test(url)) {
    throw new Error(`Expected a local image URL, received "${url}"`);
  }
  const parts = url.slice(1).split("/").map(decodeURIComponent);
  if (parts.some((part) => !part || part === "." || part === ".." || /[/\\:\x00]/.test(part))) {
    throw new Error(`Invalid image path "${url}"`);
  }
  return resolve(root, ...parts);
}

export function createImageFileChecker() {
  const directories = new Map();
  return async (root, file) => {
    const path = relative(root, file);
    if (!path || isAbsolute(path) || path === ".." || path.startsWith(`..${sep}`)) {
      throw new Error(`Image is outside the expected directory: ${file}`);
    }

    let parent = await realpath(root);
    for (const part of path.split(sep)) {
      if (!directories.has(parent)) directories.set(parent, readdir(parent));
      const entries = await directories.get(parent);
      if (!entries.includes(part)) {
        const match = entries.find((entry) => entry.toLowerCase() === part.toLowerCase());
        throw new Error(match ? `Path case mismatch: "${part}", expected "${match}" in ${file}` : `Image does not exist: ${file}`);
      }
      const next = resolve(parent, part);
      parent = await realpath(next);
      if (parent !== next) throw new Error(`Image path resolves through a symlink: ${file}`);
    }
    return parent;
  };
}
