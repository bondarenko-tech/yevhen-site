/**
 * Validate the editorial decision independently of the HTML it produces.
 * The legacy tuple identifies the original entry's exact image path and bytes.
 */
export function chooseImageAlt({ id, image, hash, legacy, alt, decorative, previousTitle }) {
  if (alt !== undefined && (!alt.trim() || decorative)) {
    throw new Error(`${id}: choose a nonempty imageAlt or imageDecorative, not both`);
  }
  if (!image) {
    if (alt !== undefined || decorative) throw new Error(`${id}: alt decision without a cover`);
    return undefined;
  }
  if (alt !== undefined) return { alt: alt.trim(), role: "editorial" };
  if (decorative) return { alt: "", role: "decorative" };
  if (legacy?.[0] !== image || legacy?.[1] !== hash || !/^[a-f0-9]{64}$/.test(hash ?? "")) {
    throw new Error(`${id}: new or changed cover requires imageAlt or imageDecorative: true`);
  }
  return { alt: previousTitle, role: "legacy" };
}
