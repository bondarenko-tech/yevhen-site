type Collection = "produkte" | "vergleiche" | "verstehen";

type Entry = {
  id: string;
  slug: string;
  collection: Collection;
  body: string;
  data: {
    title: string;
    kategorie: string;
    typ?: string;
    tags?: string[];
    themen?: string[];
    fokusProduktTyp?: string;
    teaser?: string;
    gtin13?: string;
    mpn?: string;
    sku?: string;
    brand?: string | { name: string };
  };
};

const minimumRelevance = 7;
const site = "https://yevhenbondarenko.com";
const genericTypes = new Set([
  "produkt", "vergleich", "verstehen", "ratgeber", "sonstiges",
  "smart home", "strom", "sicherheit", "klima", "netzwerk", "beleuchtung",
]);
const commonWords = new Set(
  ("akku amazon auf dem den der die dein eine elektrisch erklaert erfahrungen fuer geraete gehoert hilft " +
    "kaufberatung kaufen lohnt oder ohne ratgeber richtig sollte smart technik test vergleich verstehen welche " +
    "welcher welches wirklich wissen zuhause ueberblick unterschiede wann wichtig besser bessere besten modelle " +
    "geraet produkt home energie strom power mehr wahl passt sinnvoll loesung").split(" "),
);

// Topics describe use cases. A shared manufacturer or protocol alone is not a topic.
const topicPatterns = {
  thermalImaging: /waermebildkamera|thermal camera|infrarotkamera/,
  jumpStarting: /starthilfe|jump starter|startbooster/,
  roomCooling: /raum kuehlen|wohnung kuehlen|raumkuehlung|klimaanlage|klimageraet|ventilator|luftkuehler/,
  airCleaning: /luftreiniger|luftreinigung|air purifier/,
  humidity: /luftentfeuchter|luftentfeuchtung|entfeuchter|hygrometer|luftfeuchtigkeit/,
  smartPlug: /smart plug|shelly (?:outdoor )?plug|smarte steckdose|wlan steckdose|zwischensteckdose/,
  wiredRelay: /unterputz relais|unterputzrelais|hutschienenrelais|schaltrelais|smart relais|wlan relais/,
  powerStrip: /steckdosenleist|mehrfachsteckdos|power strip/,
  energyMeter: /smart meter|stromzaehler|energiemessgeraet|energiemessung|strommessgeraet|strommessung|verbrauchsmess/,
  portablePower: /powerstation|power station/,
  balconySolar: /balkonkraftwerk|balkonsolar|solarbank/,
  wifiCoverage: /wlan verbessern|wlan reichweite|wlan langsam|wlan probleme|wlan verbindung|repeater|mesh|wlan router|wifi router|2 4 ghz.+5 ghz|powerline/,
  wiredNetwork: /netzwerkkabel|lan kabel|ethernet|netzwerk switch|poe switch/,
  robotVacuum: /saugroboter|wischroboter|robot vacuum/,
  vacuum: /akku staubsauger|akkustaubsauger|handstaubsauger|wischsauger/,
  doorbell: /tuerklingel|doorbell|tuersprechanlage/,
  surveillance: /ueberwachungskamera|aussenkamera|innenkamera|sicherheitskamera/,
  smartLock: /tuerschloss|smart lock/,
  charger: /ladegeraet|usb c charger|netzteil/,
};

function normalize(value: string) {
  return value.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe")
    .replace(/ü/g, "ue").replace(/ß/g, "ss").normalize("NFKD")
    .replace(/[^a-z0-9]+/g, " ").trim();
}

function words(value: string) {
  return new Set(value.split(" ").filter(word => word.length >= 4 && !commonWords.has(word) && !/^\d+$/.test(word)));
}

function topics(value: string) {
  return new Set(Object.entries(topicPatterns).filter(([, pattern]) => pattern.test(value)).map(([topic]) => topic));
}

function canonicalPath(entry: Entry) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.slug)) return undefined;
  if (entry.collection !== "produkte") return `/${entry.collection}/${entry.slug}/`;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.data.kategorie)) return undefined;
  return `/empfehlungen/${entry.data.kategorie}/${entry.slug}/`;
}

function editorialLinks(body: string) {
  const paths = new Set<string>();
  const pattern = /(?<![\w/])(?:https?:\/\/[^\s/"'<>]+)?\/(?:empfehlungen|vergleiche|verstehen|ratgeber)\/[a-z\d][a-z\d/-]*/gi;
  for (const [link] of body.matchAll(pattern)) {
    if (!URL.canParse(link, site)) continue;
    const url = new URL(link, site);
    if (url.origin === site) paths.add(`${url.pathname.replace(/\/+$/, "")}/`);
  }
  return paths;
}

function productKeys(entry: Entry) {
  if (entry.collection !== "produkte") return [];
  const { gtin13, mpn, sku, brand } = entry.data;
  const name = typeof brand === "string" ? brand : brand?.name;
  const keys: string[] = [];
  if (gtin13 && /^\d{13}$/.test(gtin13)) keys.push(`gtin:${gtin13}`);
  if (name && mpn) keys.push(`mpn:${normalize(name)}:${normalize(mpn)}`);
  if (name && sku) keys.push(`sku:${normalize(name)}:${normalize(sku)}`);
  return keys;
}

function overlap<T>(left: Set<T>, right: Set<T>) {
  return [...left].filter(value => right.has(value)).length;
}

function describe<E extends Entry>(entry: E, href: string) {
  const type = normalize(entry.data.typ ?? "");
  const primary = normalize(`${entry.data.title} ${entry.slug} ${type}`);
  const tags = (entry.data.tags ?? []).map(normalize);
  const links = editorialLinks(entry.body);
  const primaryTopics = topics(primary);
  if (!/smart meter|stromzaehler|energiemessgeraet|strommessgeraet|verbrauchsmessgeraet/.test(primary)) {
    // Power metering can be a feature of a plug or relay. It does not make
    // that device a dedicated meter for recommendation purposes.
    primaryTopics.delete("energyMeter");
  }
  const tagTopics = tags.map(tag => topics(tag));
  const sourceTopics = new Set(primaryTopics);
  for (const tagTopic of new Set(tagTopics.flatMap(match => [...match]))) {
    if (tagTopics.filter(match => match.has(tagTopic)).length >= 2) sourceTopics.add(tagTopic);
  }
  return {
    entry, href, type, links, tags: new Set(tags.filter(tag => words(tag).size >= 2)),
    titleWords: words(primary),
    primaryTopics,
    sourceTopics,
    productLinks: new Set([...links].filter(link => /^\/empfehlungen\/[^/]+\/[^/]+\/$/.test(link))),
    models: productKeys(entry),
  };
}

type Candidate = ReturnType<typeof describe>;

function score(source: Candidate, candidate: Candidate, frequencies: Map<string, number>, maxFrequency: number) {
  const a = source.entry;
  const b = candidate.entry;
  const editorial =
    (a.collection === "verstehen" && b.data.themen?.includes(a.slug)) ||
    (b.collection === "verstehen" && a.data.themen?.includes(b.slug));
  const exactType = candidate.type && !genericTypes.has(candidate.type) &&
    (source.type === candidate.type || normalize(a.data.fokusProduktTyp ?? "") === candidate.type);
  const commonTopics = overlap(source.sourceTopics, candidate.primaryTopics);
  const directTopics = overlap(source.primaryTopics, candidate.primaryTopics);
  const sharedProducts = overlap(source.productLinks, candidate.productLinks);
  if (!editorial && !exactType && !sharedProducts && source.sourceTopics.size &&
    candidate.primaryTopics.size && !commonTopics) return 0;
  const sharedTags = overlap(source.tags, candidate.tags);
  const sharedWords = [...source.titleWords].filter(word =>
    candidate.titleWords.has(word) && (frequencies.get(word) ?? 0) <= maxFrequency
  ).length;

  // Two concrete shared words, a specific shared tag backed by a title word,
  // or a known topic/type are evidence. Category cannot make an item eligible.
  const relevance = Number(Boolean(editorial)) * 40 + Number(Boolean(exactType)) * 12 +
    Math.min(commonTopics, 2) * 7 + Math.min(directTopics, 2) * 3 +
    Math.min(sharedProducts, 2) * 10 +
    (sharedWords >= 2 ? Math.min(sharedWords * 4, 12) : 0) +
    (sharedTags && sharedWords ? Math.min(sharedTags * 7, 14) : 0);
  if (relevance < minimumRelevance) return 0;
  return relevance + Number(a.data.kategorie === b.data.kategorie);
}

export function createRecommendationIndex<E extends Entry>(entries: E[], redirects: ReadonlySet<string>) {
  const byHref = new Map<string, ReturnType<typeof describe<E>>>();
  // Even duplicate route records have a predictable priority independent of enumeration.
  const ordered = [...entries].sort((a, b) => compareKeys(a.id, b.id) || compareKeys(a.data.title, b.data.title));
  for (const entry of ordered) {
    const href = canonicalPath(entry);
    if (!href || redirects.has(href) || byHref.has(href)) continue;
    byHref.set(href, describe(entry, href));
  }
  const candidates = [...byHref.values()];
  const frequencies = new Map<string, number>();
  for (const item of candidates) {
    for (const word of item.titleWords) frequencies.set(word, (frequencies.get(word) ?? 0) + 1);
  }

  return function recommend<C extends Collection>(entry: Entry, collection: C, limit: number) {
    const href = canonicalPath(entry);
    const source = href ? byHref.get(href) : undefined;
    if (!source || limit <= 0) return [];
    const seenModels = new Set(source.models);
    return candidates
      .filter(item => item.entry.collection === collection && item.href !== href && !source.links.has(item.href))
      .map(item => ({ item, score: score(source, item, frequencies, Math.max(3, candidates.length * 0.1)) }))
      .filter(result => result.score > 0)
      .sort((a, b) => b.score - a.score || compareKeys(a.item.href, b.item.href))
      .filter(({ item }) => {
        if (item.models.some(key => seenModels.has(key))) return false;
        item.models.forEach(key => seenModels.add(key));
        return true;
      })
      .slice(0, limit)
      .map(({ item }) => ({
        href: item.href,
        entry: item.entry as Extract<E, { collection: C }>,
        title: item.entry.data.title,
        teaser: item.entry.data.teaser,
      }));
  };
}

function compareKeys(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function recommendationItemList(
  canonical: string,
  id: string,
  name: string,
  items: ReadonlyArray<{ href: string; title: string }>,
) {
  return {
    "@type": "ItemList",
    "@id": `${canonical}#${id}`,
    name,
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      url: new URL(item.href, canonical).href,
      name: item.title,
    })),
  };
}
