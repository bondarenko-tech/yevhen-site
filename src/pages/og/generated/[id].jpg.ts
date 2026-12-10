import type { APIRoute, GetStaticPaths } from "astro";
import { getCollection } from "astro:content";
import { renderSocialPreview, resolveSocialPreview, type SocialPreview } from "../../../lib/images/editorial-images";

export const prerender = true;

export const getStaticPaths: GetStaticPaths = async () => {
  const collections = await Promise.all([
    getCollection("produkte"),
    getCollection("vergleiche"),
    getCollection("verstehen"),
    getCollection("ratgeber"),
  ]);
  const images = new Map<string, SocialPreview>();
  const legacyFiles = new Set<string>();
  for (const entry of collections.flat()) {
    if (entry.data.image === undefined) continue;
    const preview = await resolveSocialPreview(entry.data.image, `${entry.collection}/${entry.id}`);
    images.set(preview.id, preview);
    if (preview.legacySize) legacyFiles.add(preview.file);
  }
  if (legacyFiles.size && !import.meta.env.DEV) {
    console.warn(`[editorial-images] ${legacyFiles.size} unchanged existing cover files differ from 1200 × 900`);
  }
  return [...images.values()].map((preview) => ({ params: { id: preview.id }, props: { preview } }));
};

export const GET: APIRoute<{ preview: SocialPreview }> = async ({ props: { preview } }) => {
  try {
    return new Response(new Uint8Array(await renderSocialPreview(preview)), {
      headers: { "Content-Type": "image/jpeg" },
    });
  } catch (error) {
    throw new Error(`Could not decode or render cover ${preview.file}`, { cause: error });
  }
};
