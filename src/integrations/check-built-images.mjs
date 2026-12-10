import { readdir, readFile, stat } from "node:fs/promises";
import { extname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createImageFileChecker, localImagePath, sharp } from "../lib/images/image-files.mjs";

function metadata(html, key) {
  const tag = [...html.matchAll(/<meta\b[^>]*>/g)]
    .find(([tag]) => tag.includes(`property="${key}"`) || tag.includes(`name="${key}"`));
  return tag?.[0].match(/\bcontent="([^"]*)"/)?.[1];
}

export default function checkBuiltImages() {
  let origin;
  return {
    name: "check-built-images",
    hooks: {
      "astro:config:done": ({ config }) => { origin = new URL(config.site).origin; },
      "astro:build:done": async ({ dir, logger }) => {
        const root = fileURLToPath(dir);
        const checkFile = createImageFileChecker();
        const checked = new Map();
        const generated = new Map();
        const previews = "/og/generated/";
        const figureSizes = new Set();

        async function inspect(path) {
          if (!checked.has(path)) {
            const file = await checkFile(root, localImagePath(path, root));
            const image = sharp(file, { failOn: "warning" });
            const { format, autoOrient, width, height } = await image.metadata();
            if (!width || !height) throw new Error(`Invalid image: ${path}`);
            // Metadata alone can succeed on a truncated file.
            await image.clone().resize(1, 1).raw().toBuffer();
            checked.set(path, { format, ...(autoOrient ?? { width, height }) });
            if (path.startsWith(previews)) generated.set(path, (await stat(file)).size);
          }
          return checked.get(path);
        }

        async function inspectUrl(raw, context) {
          try {
            const url = new URL(raw, origin);
            if (url.origin !== origin || url.search || url.hash) throw new Error(`Unexpected image URL: ${raw}`);
            return await inspect(url.pathname);
          } catch (error) {
            throw new Error(`${context}: ${error.message}`, { cause: error });
          }
        }

        for (const name of await readdir(root, { recursive: true })) {
          if (extname(name) !== ".html") continue;
          const html = await readFile(resolve(root, name), "utf8");
          const social = metadata(html, "og:image");
          if (!social || social !== metadata(html, "twitter:image")) {
            throw new Error(`${name}: missing or inconsistent social image URLs`);
          }
          const { width, height, format } = await inspectUrl(social, name);
          if (Number(metadata(html, "og:image:width")) !== width || Number(metadata(html, "og:image:height")) !== height) {
            throw new Error(`${name}: Open Graph dimensions do not match ${social}`);
          }
          if (new URL(social).pathname.startsWith(previews) && (width !== 1200 || height !== 630 || format !== "jpeg")) {
            throw new Error(`${name}: invalid social preview ${social}`);
          }

          for (const [figure] of html.matchAll(/<figure\b[^>]*>.*?<\/figure>/gs)) {
            const image = figure.match(/<img\b[^>]*\bsrc="(\/images\/[^"]+)"[^>]*>/);
            if (!image) continue;
            const [, path] = image;
            const size = await inspectUrl(path, name);
            const w = image[0].match(/\bwidth="(\d+)"/)?.[1];
            const h = image[0].match(/\bheight="(\d+)"/)?.[1];
            if ((w && Number(w) !== size.width) || (h && Number(h) !== size.height)) figureSizes.add(path);
          }
        }

        const sitemap = await readFile(resolve(root, "image-sitemap.xml"), "utf8");
        for (const [, url] of sitemap.matchAll(/<image:loc>([^<]+)<\/image:loc>/g)) {
          await inspectUrl(url.replaceAll("&amp;", "&"), "image-sitemap.xml");
        }

        const directory = resolve(root, "og", "generated");
        const files = await readdir(directory);
        if (files.some((file) => !generated.has(`${previews}${file}`))) {
          throw new Error(`Unreferenced files in ${relative(root, directory)}`);
        }
        if (figureSizes.size) logger.warn(`${figureSizes.size} existing figure images have mismatched HTML dimensions: ${[...figureSizes].sort().join(", ")}`);
        const bytes = [...generated.values()].reduce((total, size) => total + size, 0);
        logger.info(`Verified ${generated.size} social previews (${bytes} bytes), social metadata and Image Sitemap`);
      },
    },
  };
}
