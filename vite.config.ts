import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'VITE_')
  const rawBase = (env.VITE_BASE_PATH || '/').trim()
  const base = rawBase.endsWith('/') ? rawBase : `${rawBase}/`

  return {
    base,
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg'],
        manifest: {
          id: base,
          start_url: base,
          scope: base,
          name: 'InkFlow — 极简云端写作笔记',
          short_name: 'InkFlow',
          description: '类 Bear / Typora 极简离线优先云端 Markdown 写作笔记',
          theme_color: '#FAF9F6',
          background_color: '#FAF9F6',
          display: 'standalone',
          icons: [
            {
              src: 'icon.svg',
              sizes: 'any',
              type: 'image/svg+xml',
              purpose: 'any maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
          navigateFallbackDenylist: [/^\/api\//, /^\/auth\//, /^\/rest\//, /^\/storage\//],
          runtimeCaching: [],
        },
      }),
    ],
  }
})
