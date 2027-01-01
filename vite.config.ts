import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// Two builds from one source: the phone app (installable web page) and the page inside the Windows app.
export default defineConfig(({ mode }) => {
  const desktop = mode === 'desktop'
  return {
    base: './',
    worker: { format: 'es' as const },
    build: { outDir: desktop ? 'dist-electron/renderer' : 'dist-web', emptyOutDir: true, target: desktop ? 'chrome140' : ['safari16.4', 'chrome110'], chunkSizeWarningLimit: 900 },
    plugins: [
      react(),
      ...(desktop ? [] : [VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icons/*', 'scanner/*'],
        workbox: { globPatterns: ['**/*.{js,css,html,woff2,png,svg,wasm,bin}'], globIgnores: ['**/inter-{cyrillic,greek,vietnamese}*'], maximumFileSizeToCacheInBytes: 6_000_000, cleanupOutdatedCaches: true },
        manifest: {
          name: 'SlipDrop', short_name: 'SlipDrop', description: 'Snap a receipt and find it on your PC, cropped and named.',
          start_url: './', scope: './', display: 'standalone', orientation: 'portrait', background_color: '#000000', theme_color: '#000000',
          icons: [
            { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
      })]),
    ],
  }
})
