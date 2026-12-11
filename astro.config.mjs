import { defineConfig } from "astro/config";
import tailwind from "@astrojs/tailwind";
import mdx from "@astrojs/mdx";
import checkBuiltImages from "./src/integrations/check-built-images.mjs";
import checkBuiltHeadings from "./src/integrations/check-built-headings.mjs";
import checkBuiltMain from "./src/integrations/check-built-main.mjs";
import checkBuiltTechnicalFacts from "./src/integrations/check-built-technical-facts.mjs";
import checkBuiltAltTexts from "./src/integrations/check-built-alt-texts.mjs";
import checkBuiltSeo from "./src/integrations/check-built-seo.mjs";
import normalizeEditorialHeadings from "./src/integrations/normalize-editorial-headings.mjs";

export default defineConfig({
  site: "https://yevhenbondarenko.com",
  trailingSlash: "always",

  integrations: [
    tailwind(),
    mdx({ rehypePlugins: [normalizeEditorialHeadings] }),
    checkBuiltImages(),
    checkBuiltHeadings(),
    checkBuiltMain(),
    checkBuiltTechnicalFacts(),
    checkBuiltAltTexts(),
    checkBuiltSeo(),
  ],

  build: {
    format: "directory"
  },

  compressHTML: true
});
