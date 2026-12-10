type EditorialDateFields = {
  datePublished?: string;
  datum?: string;
  dateModified?: string;
};

export type ResolvedEditorialDates = {
  datePublished?: string;
  dateModified?: string;
};

function parseEditorialDate(value?: string): string | undefined {
  const input = value?.trim();
  if (!input || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z)?$/.test(input)) {
    return undefined;
  }

  const day = input.slice(0, 10);
  const date = new Date(input);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day || day.startsWith("0000-")) {
    return undefined;
  }

  return day;
}

export function resolveEditorialDates(data: EditorialDateFields): ResolvedEditorialDates {
  const datePublished = parseEditorialDate(data.datePublished) ?? parseEditorialDate(data.datum);
  const modified = parseEditorialDate(data.dateModified);
  const dateModified = datePublished && modified && modified >= datePublished ? modified : undefined;

  return { datePublished, dateModified };
}

export function getEditorialLastmod(data: EditorialDateFields): string | undefined {
  const { datePublished, dateModified } = resolveEditorialDates(data);
  return dateModified ?? datePublished;
}
