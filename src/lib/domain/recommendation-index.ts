import { getCollection } from "astro:content";
import { getRedirectSources } from "../redirects";
import { createRecommendationIndex } from "./recommendations";

async function loadIndex() {
  const [products, comparisons, topics, redirects] = await Promise.all([
    getCollection("produkte"), getCollection("vergleiche"), getCollection("verstehen"), getRedirectSources(),
  ]);
  return createRecommendationIndex([...products, ...comparisons, ...topics], redirects);
}

let buildIndex: ReturnType<typeof loadIndex> | undefined;

export function getRecommendationIndex() {
  if (import.meta.env.DEV) return loadIndex();
  return buildIndex ??= loadIndex();
}
