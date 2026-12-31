import { parseFragment } from "parse5";

const normalize = text => text.replace(/\s+/gu, " ").trim();
const children = node => node.childNodes ?? [];
const has = (node, name) => node.attrs?.some(attr => attr.name === name);
const excluded = node => has(node, "hidden") ||
  ["script", "style", "template", "noscript"].includes(node.tagName);

function text(node) {
  if (excluded(node)) return "";
  return node.value ?? children(node).map(text).join("");
}

// Only mark up complete heading/answer pairs in the rendered article.
// Frontmatter alone, navigation and related cards are not evidence of a FAQ.
export function visibleFaq(html, faq) {
  const pairs = new Map();
  function visit(node, editorial = false) {
    if (excluded(node)) return;
    editorial ||= has(node, "data-editorial-content");
    let question;
    for (const child of children(node)) {
      if (child.nodeName === "#comment" || (child.nodeName === "#text" && !child.value.trim())) continue;
      if (editorial && question && child.tagName === "p") {
        pairs.set(question, normalize(text(child)));
      }
      question = /^h[2-6]$/.test(child.tagName) ? normalize(text(child)) : undefined;
      visit(child, editorial);
    }
  }
  visit(parseFragment(html));
  return faq.filter(({ q, a }) => normalize(a) && pairs.get(normalize(q)) === normalize(a));
}
