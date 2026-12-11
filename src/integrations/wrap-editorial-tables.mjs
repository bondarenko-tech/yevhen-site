import { relative } from "node:path";
import { fileURLToPath } from "node:url";

const contentDir = fileURLToPath(new URL("../content/", import.meta.url));

export default function wrapEditorialTables() {
  return (tree, file) => {
    if (!file.path) return;
    const source = relative(contentDir, file.path).replaceAll("\\", "/");
    if (!/^(produkte|vergleiche|verstehen|ratgeber)\/.+\.mdx$/.test(source)) return;

    function wrap(node) {
      if (!node.children) return;
      node.children = node.children.map(child => {
        const table = child.type === "element" && child.tagName === "table";
        const jsxTable = child.type === "mdxJsxFlowElement" && child.name === "table";
        if (table || jsxTable) {
          return {
            type: "element",
            tagName: "div",
            properties: { className: ["editorial-table-scroll"] },
            children: [child],
          };
        }
        wrap(child);
        return child;
      });
    }

    wrap(tree);
  };
}
