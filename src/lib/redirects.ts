import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

// Cloudflare Pages uses public/_redirects. Read the same rules during prerendering
// so exact redirect sources cannot be advertised as canonical sitemap URLs.
export async function getRedirectSources(): Promise<Set<string>> {
  const text = await readFile(resolve(process.cwd(), "public", "_redirects"), "utf8");
  const sources = new Set<string>();

  for (const line of text.split(/\r?\n/)) {
    const rule = line.trim();
    if (!rule || rule.startsWith("#")) continue;

    const [source, destination, status] = rule.split(/\s+/);
    if (!source || !destination) continue;
    if (!/^(301|302|303|307|308)$/.test(status ?? "")) continue;

    // Match literal paths only. Do not normalize the trailing slash:
    // /links and /links/ can have different redirect behavior.
    if (!source.startsWith("/") || source.startsWith("//") || /[*:?#]/.test(source)) continue;
    sources.add(source);
  }

  return sources;
}
