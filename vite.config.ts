import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import {
  FORM_DATA_CACHE,
  FORM_DATA_MAX_AGE_SECONDS,
  FORM_DATA_MAX_ENTRIES,
  FORM_INDEX_CACHE,
} from './src/lib/exercise3d/cacheNames.ts'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/icon-source.svg'],
      manifest: {
        name: 'Onyx',
        short_name: 'Onyx',
        description: 'Self-hosted workout, cardio, and body tracking',
        start_url: '/',
        display: 'standalone',
        background_color: '#000000',
        theme_color: '#000000',
        icons: [
          {
            src: '/icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: '/icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: '/icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // App-shell precaching only — Supabase requests stay network-only
        // since offline data reads/writes are out of scope.
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
        // The 3D form player (three.js) is large and used rarely: it is not
        // precached. Like the clips and rigs under /exercise-3d/, it is cached
        // at runtime the first time the form sheet opens, so only what was
        // actually viewed is stored and it then works offline.
        globIgnores: ['**/ExerciseFormPlayer-*.js'],
        // A missing 3D data file must be a real 404, not the app shell.
        navigateFallbackDenylist: [/^\/exercise-3d\//],
        runtimeCaching: [
          {
            // The hosted data index names the active data folder, so it is
            // served from cache and refreshed in the background. First match
            // wins, so this rule comes before the generic one below.
            urlPattern: ({ url }) => url.pathname === '/exercise-3d/v2/index.json',
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: FORM_INDEX_CACHE,
              expiration: { maxEntries: 2 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // Clips, rigs, skins and equipment: only what was viewed, capped
            // (a viewed exercise is roughly 6 to 10 files), and dropped first
            // when the browser runs short of storage. Never precached.
            urlPattern: ({ url }) => url.pathname.startsWith('/exercise-3d/'),
            handler: 'CacheFirst',
            options: {
              cacheName: FORM_DATA_CACHE,
              expiration: {
                maxEntries: FORM_DATA_MAX_ENTRIES,
                maxAgeSeconds: FORM_DATA_MAX_AGE_SECONDS,
                purgeOnQuotaError: true,
              },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            urlPattern: ({ url }) => /^\/assets\/ExerciseFormPlayer-[^/]+\.js$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'exercise-3d-code',
              expiration: { maxEntries: 3 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
  },
})
