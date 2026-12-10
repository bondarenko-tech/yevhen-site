import { defineConfig } from "astro/config";
import tailwind from "@astrojs/tailwind";
import mdx from "@astrojs/mdx";
import checkBuiltImages from "./src/integrations/check-built-images.mjs";

export default defineConfig({
  site: "https://yevhenbondarenko.com",
  trailingSlash: "always",

  integrations: [tailwind(), mdx(), checkBuiltImages()],

  build: {
    format: "directory"
  },

  compressHTML: true
});
