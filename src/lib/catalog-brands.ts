import { compareGerman, compareKeys } from "./catalog-order";
import { slugify } from "./slugify";

const reviewedNames = new Map<string, { name: string; variants: readonly string[] }>([
  ["anker", { name: "Anker", variants: ["ANKER", "Anker"] }],
  ["comfee", { name: "Comfee", variants: ["COMFEE", "Comfee"] }],
  ["de-longhi", { name: "De’Longhi", variants: ["De'Longhi", "De’Longhi"] }],
  ["dreo", { name: "DREO", variants: ["Dreo", "DREO"] }],
  ["eightree", { name: "EIGHTREE", variants: ["EIGHTREE", "Eightree"] }],
  ["fritz", { name: "FRITZ!", variants: ["FRITZ!", "Fritz"] }],
  ["lupus-electronics", { name: "LUPUS Electronics", variants: ["LUPUS Electronics", "Lupus Electronics"] }],
  ["meross", { name: "Meross", variants: ["Meross", "meross"] }],
  ["mova", { name: "MOVA", variants: ["MOVA", "Mova"] }],
  ["solartronics", { name: "solartronics", variants: ["SOLARTRONICS", "solartronics"] }],
  ["tado", { name: "tado°", variants: ["Tado", "tado°"] }],
]);

type BrandEntry = { data: { brand?: unknown; kategorie?: string } };

export function collectCatalogBrands(entries: readonly BrandEntry[]) {
  const groups = new Map<string, { variants: Set<string>; categories: Set<string>; count: number }>();

  for (const { data } of entries) {
    if (typeof data.brand !== "string") continue;
    const name = data.brand.trim();
    const slug = slugify(name);
    if (!slug) continue;

    const group = groups.get(slug) ?? { variants: new Set<string>(), categories: new Set<string>(), count: 0 };
    group.variants.add(name);
    if (data.kategorie) group.categories.add(data.kategorie);
    group.count++;
    groups.set(slug, group);
  }

  const failures: string[] = [];
  const brands = [...groups].map(([slug, group]) => {
    const variants = [...group.variants].sort(compareKeys);
    const reviewed = reviewedNames.get(slug);
    if (reviewed ? variants.some(name => !reviewed.variants.includes(name)) : variants.length > 1) {
      failures.push(`${slug}: ${variants.join(", ")}`);
    }

    return {
      slug,
      name: reviewed?.name ?? variants[0],
      count: group.count,
      categories: [...group.categories].sort(compareGerman),
    };
  });

  if (failures.length) {
    throw new Error(`Brand spelling requires editorial review: ${failures.sort(compareKeys).join("; ")}`);
  }
  return brands.sort((a, b) => compareGerman(a.name, b.name, a.slug, b.slug));
}
