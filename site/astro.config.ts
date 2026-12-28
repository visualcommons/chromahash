import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://chromahash.justinchung.net",
  // The default joins words across line breaks before a link.
  compressHTML: true,
  devToolbar: { enabled: false },
  // `build.format: "file"` would serve /gallery.html; Cloudflare Pages serves
  // directories without a redirect, so the default is kept.
  vite: {
    // The ChromaHash package is linked from the folder beside this one.
    server: { fs: { allow: [".."] } },
  },
});
