import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";
import autoscoreUpload from "./vite.autoscoreUpload.js";

export default defineConfig(({ command }) => ({
  plugins: [
    react(),
    tailwindcss(),
    // Photos from the auto-score capture page land in train_photos/ (dev/preview only).
    autoscoreUpload(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["sloth.svg", "favicon.ico", "apple-touch-icon-180x180.png"],
      workbox: {
        // Deliberately no mp3 here: the caller pack is 187 files / ~3 MB, and
        // precaching it would make every visitor download the whole voice pack
        // on first load. It is cached on use via runtimeCaching below instead.
        globPatterns: ["**/*.{js,css,html,ico,png,svg}"],
        runtimeCaching: [
          {
            urlPattern: /\/audio\/caller\/.*\.(?:mp3|json)$/,
            handler: "CacheFirst",
            options: {
              cacheName: "caller-audio",
              // Above the pack size (352 files: 172 scores, 16 calls,
              // 164 requirement numbers) so nothing evicts mid-match.
              expiration: { maxEntries: 400 },
              // Audio responses are opaque when served cross-origin; 0 covers
              // the same-origin 200 case we actually have.
              cacheableResponse: { statuses: [0, 200] },
              rangeRequests: true,
            },
          },
        ],
      },
      manifest: {
        name: "Darts Minigames",
        short_name: "Darts",
        description: "Dart Counter und Tic-Tac-Toe Checkout für 2–6 Spieler",
        theme_color: "#020617",
        background_color: "#020617",
        display: "standalone",
        orientation: "any",
        start_url: command === "build" ? "/darts-minigames/" : "/",
        scope: command === "build" ? "/darts-minigames/" : "/",
        icons: [
          {
            src: "pwa-64x64.png",
            sizes: "64x64",
            type: "image/png",
          },
          {
            src: "pwa-192x192.png",
            sizes: "192x192",
            type: "image/png",
          },
          {
            src: "pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
          },
          {
            src: "maskable-icon-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
    }),
  ],
  base: command === "build" ? "/darts-minigames/" : "/",
}));
