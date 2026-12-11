import { resolveEditorialDates } from "./utils/editorialDates";

type CatalogEntry = {
  id: string;
  data: Parameters<typeof resolveEditorialDates>[0] & {
    title?: string;
    featured?: boolean;
  };
};

const german = new Intl.Collator("de");

export function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function compareGerman(a: string, b: string, keyA = a, keyB = b): number {
  return german.compare(a, b) || compareKeys(keyA, keyB);
}

export function byPublicationDate<T extends CatalogEntry>(
  entries: readonly T[],
  { featuredFirst = false }: { featuredFirst?: boolean } = {},
): T[] {
  return entries
    .map(entry => ({ entry, date: resolveEditorialDates(entry.data).datePublished ?? "" }))
    .sort((a, b) =>
      (featuredFirst ? Number(Boolean(b.entry.data.featured)) - Number(Boolean(a.entry.data.featured)) : 0) ||
      compareKeys(b.date, a.date) ||
      compareKeys(a.entry.id, b.entry.id)
    )
    .map(({ entry }) => entry);
}

export function byGermanTitle<T extends CatalogEntry>(entries: readonly T[]): T[] {
  return [...entries].sort((a, b) => compareGerman(a.data.title ?? "", b.data.title ?? "", a.id, b.id));
}
