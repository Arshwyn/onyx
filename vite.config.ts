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
  build: {
    rolldownOptions: {
      output: {
        // Libraries get their own chunks, which keeps every chunk under Vite's
        // 500 kB limit. The three.js chunks are named "three-*" so the service
        // worker can treat them like the lazy player that is their only user.
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/ },
            { name: 'supabase', test: /node_modules[\\/]@supabase[\\/]/ },
            { name: 'three-core', test: /node_modules[\\/]three[\\/]build[\\/]three\.core/ },
            { name: 'three-render', test: /node_modules[\\/]three[\\/]/ },
          ],
        },
      },
    },
  },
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
        globIgnores: ['**/ExerciseFormPlayer-*.js', '**/three-*.js', '**/catalog.generated-*.js'],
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
            // The generated exercise catalog is only loaded once the hosted 3D
            // set is found, so it is cached at first use instead of precached.
            urlPattern: ({ url }) => /^\/assets\/catalog\.generated-[^/]+\.js$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'exercise-catalog',
              expiration: { maxEntries: 2 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            urlPattern: ({ url }) => /^\/assets\/(ExerciseFormPlayer|three-core|three-render)-[^/]+\.js$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'exercise-3d-code',
              expiration: { maxEntries: 9 },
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
