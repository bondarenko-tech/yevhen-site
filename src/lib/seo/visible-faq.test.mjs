import test from "node:test";
import assert from "node:assert/strict";
import { visibleFaq } from "./visible-faq.mjs";

const faq = [{ q: "LAN & WLAN?", a: "Beides möglich." }];
const pair = "<h3>LAN &amp; WLAN?</h3>\n<p><strong>Beides</strong> möglich.</p>";
const article = body => '<div data-editorial-content>' + body + '</div>';

test("keeps matching visible FAQ pairs including inline markup", () => {
  assert.deepEqual(visibleFaq(article(pair), [...faq, { q: "Andere Frage?", a: "Nein." }]), faq);
});

test("ignores unrelated, hidden, incomplete and mismatched answers", () => {
  for (const html of [pair, article("<div hidden>" + pair + "</div>"),
    article(pair.replace("<p>", "<p hidden>")), article(pair.replace("Beides", "Nicht")),
    article(pair.replace("<p>", "<h3>Andere Frage?</h3><p>")), article("")]) {
    assert.deepEqual(visibleFaq(html, faq), []);
  }
});
