export const defaultSeoTitle = "Technik Übersichten, Vergleiche & Erklärungen | Yevhen Bondarenko";
const emptyTitleFallback = "Yevhen Bondarenko – Smarte Technik";
export const defaultSeoDescription =
  "Unabhängige Produktübersichten, technische Einordnung und verständliche Vergleiche für Zuhause.";

const clean = value => value?.replace(/\s+/gu, " ").trim();

export function resolveSeoFields({ title, description, product }) {
  const sourceTitle = title ?? product?.title ?? defaultSeoTitle;
  const sourceDescription = description ?? product?.description ?? product?.teaser ?? product?.title;
  return {
    title: clean(sourceTitle) || emptyTitleFallback,
    description: clean(sourceDescription?.replace(/<\/?[a-z][\w:-]*(?:\s+[^<>]*?)?\s*\/?>/gi, " ")) ||
      defaultSeoDescription,
  };
}

// Keep the published image alternative stable while SEO titles become unabridged.
export function legacySocialImageAlt(title) {
  if (title.length <= 65) return title;
  const prefix = title.slice(0, 66);
  return prefix.slice(0, prefix.lastIndexOf(" ")).trim() + "...";
}
