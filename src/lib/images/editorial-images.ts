import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { ImageMetadata } from "astro";
import { createImageFileChecker, localImagePath, sharp } from "./image-files.mjs";
import legacyCoverSizes from "./legacy-cover-sizes.json";
import legacyCoverAlt from "./legacy-cover-alt.json";
import { chooseImageAlt } from "./image-alt.mjs";

export type EditorialImage = string | ImageMetadata;
export type DisplayImage = { src: string; width: number; height: number };

const root = process.cwd();
const publicRoot = resolve(root, "public");
const checkFile = createImageFileChecker();
const sourceCache = new Map<string, Promise<ImageSource>>();
// Size exceptions apply only to the exact copies present before this change.
const legacyHashes = new Map(Object.entries(legacyCoverSizes));

const preview = {
  width: 1200,
  height: 630,
  fit: "contain",
  position: "centre",
  background: "#151b26",
  format: "jpeg",
  quality: 86,
  orientation: "auto",
  encoder: sharp.versions,
} as const;

export const fallbackImage = "/og/site.webp";

export function displayImageSrc(image?: string | Pick<ImageMetadata, "src"> | null): string {
  const src = typeof image === "string" ? image : image?.src;
  return src?.trim() ? src : fallbackImage;
}

const previewDirectory = "/og/generated/";

type ImageSource = { file: string; width: number; height: number; hash: string };
export type SocialPreview = { id: string; file: string; hash: string; legacySize: boolean };

function contentHash(contents: Buffer) {
  return createHash("sha256").update(contents).digest("hex");
}

async function readSource(root: string, file: string): Promise<ImageSource> {
  const checked = await checkFile(root, file);
  const bytes = await readFile(checked);
  const { autoOrient, width, height } = await sharp(bytes).metadata();
  const dimensions = autoOrient ?? { width, height };
  if (!dimensions.width || !dimensions.height) throw new Error(`Image has no dimensions: ${file}`);
  return { file: checked, width: dimensions.width, height: dimensions.height, hash: contentHash(bytes) };
}

async function resolveSource(image: EditorialImage, context: string) {
  try {
    const isPublic = typeof image === "string";
    // Astro 5 provides fsPath on the metadata object during prerendering.
    const file = isPublic
      ? localImagePath(image, publicRoot)
      : (image as ImageMetadata & { fsPath?: string }).fsPath;
    if (!file) throw new Error("Missing source path for the imported Astro image");
    const sourceRoot = isPublic ? publicRoot : root;
    const key = `${sourceRoot}: ${file}`;
    if (import.meta.env?.DEV) return await readSource(sourceRoot, file);
    const pending = sourceCache.get(key) ?? readSource(sourceRoot, file);
    sourceCache.set(key, pending);
    return await pending;
  } catch (error) {
    throw new Error(`${context}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

export async function resolveDisplayImage(image: EditorialImage, context: string): Promise<DisplayImage> {
  const { width, height } = await resolveSource(image, context);
  return { src: typeof image === "string" ? image : image.src, width, height };
}

export async function resolveEditorialAlt(
  collection: string,
  id: string,
  data: { image?: EditorialImage; imageAlt?: string; imageDecorative?: true },
  previousTitle?: string,
) {
  const key = `${collection}/${id}`;
  const legacy = (legacyCoverAlt as Record<string, [string, string]>)[key];
  const image = data.image;
  const hash = image && data.imageAlt === undefined && !data.imageDecorative &&
    typeof image === "string" && legacy?.[0] === image
    ? (await resolveSource(image, key)).hash
    : undefined;
  return chooseImageAlt({
    id: key,
    image: typeof image === "string" ? image : image?.src,
    hash,
    legacy,
    alt: data.imageAlt,
    decorative: data.imageDecorative,
    previousTitle,
  });
}

export async function resolveSocialPreview(image: EditorialImage, context: string): Promise<SocialPreview> {
  const { file, hash, width, height } = await resolveSource(image, context);
  const legacySize = width !== 1200 || height !== 900;
  if (legacySize && (typeof image !== "string" || legacyHashes.get(image) !== hash)) {
    throw new Error(`${context}: new cover must be 1200 × 900, received ${width} × ${height} (${file})`);
  }
  const id = createHash("sha256").update(hash).update(JSON.stringify(preview)).digest("hex");
  return { id, file, hash, legacySize };
}

export function socialImageMetadata({ id }: SocialPreview): DisplayImage {
  // The dev router enforces trailingSlash, whereas the static output is a file.
  const suffix = import.meta.env?.DEV ? "/" : "";
  return { src: `${previewDirectory}${id}.jpg${suffix}`, width: preview.width, height: preview.height };
}

export async function renderSocialPreview({ file, hash }: SocialPreview) {
  const bytes = await readFile(file);
  if (contentHash(bytes) !== hash) throw new Error(`Image changed during the build: ${file}`);
  // Contain keeps every part of the supplied artwork, including AI labels.
  return sharp(bytes, { failOn: "warning" }).autoOrient()
    .resize(preview.width, preview.height, {
      fit: preview.fit,
      position: preview.position,
      background: preview.background,
    })
    .flatten({ background: preview.background })
    .jpeg({ quality: preview.quality })
    .toBuffer();
}
