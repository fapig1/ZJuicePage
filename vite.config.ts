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
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return
            if (id.includes('/@tiptap/')) return 'tiptap'
            if (id.includes('/prosemirror-')) return 'prosemirror'
            if (id.includes('/@codemirror/')) return 'codemirror'
            if (id.includes('/katex/')) return 'katex'
            if (id.includes('/@supabase/')) return 'supabase'
            if (/\/(react-dom|react|scheduler)\//.test(id)) return 'react'
          },
          onlyExplicitManualChunks: true,
        },
      },
    },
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
          name: 'FolioTip · 叶笺',
          short_name: 'FolioTip',
          description: 'FolioTip · 叶笺是一款离线优先的 Markdown 写作与精读笔记应用，支持云同步与私有图床。',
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
