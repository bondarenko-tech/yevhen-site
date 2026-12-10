export function factKey(label, value) {
  const normalize = text => text.replace(/\s+/gu, " ").trim();
  return JSON.stringify([normalize(label), normalize(value)]);
}

/**
 * Keep the editorial order of the summary and only add previously unseen pairs below it.
 * @template {{ label: string, value: string }} Fact
 * @param {readonly Fact[]} facts
 */
export function splitTechnicalFacts(facts) {
  const summary = facts.slice(0, 5);
  const seen = new Set(summary.map(({ label, value }) => factKey(label, value)));
  const details = facts.slice(summary.length).filter(({ label, value }) => {
    const key = factKey(label, value);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { summary, details };
}
