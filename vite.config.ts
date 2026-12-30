import { themes, themeIds, themeCss, legacyThemes } from './src/styles/themes'
import { resolveSupabaseEnv } from './src/lib/supabaseEnv'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '')
  const cloud = resolveSupabaseEnv(env)
  const rawBase = (env.VITE_BASE_PATH || '/').trim()
  const base = rawBase.endsWith('/') ? rawBase : `${rawBase}/`

  return {
    base,
    envPrefix: [],
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(cloud?.url || ''),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(cloud?.anonKey || ''),
    },
    // Keep Tailwind's base declarations without its optional modern color overrides.
    css: {
      postcss: {
        plugins: [
          {
            postcssPlugin: 'legacy-colors',
            AtRule: {
              supports(rule) {
                if (/color-mix\(/.test(rule.params)) rule.remove()
              },
            },
          },
        ],
      },
    },
    build: {
      cssTarget: ['chrome65', 'safari12'],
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
      {
        name: 'appearance',
        transformIndexHtml(html) {
          const backgrounds = Object.fromEntries(
            themeIds.map(id => [id, themes[id].tokens['--bg-app']]),
          )
          return html
            .replace('<!--theme-css-->', '<style>' + themeCss + '</style>')
            .replace('__THEME_MAP__', JSON.stringify(backgrounds))
            .replace('__LEGACY_MAP__', JSON.stringify(legacyThemes))
        },
      },
      react(),
      tailwindcss(),
      {
        name: 'check-mobile-css',
        enforce: 'post',
        generateBundle(_, bundle) {
          for (const file of Object.values(bundle)) {
            if (file.type !== 'asset' || !file.fileName.endsWith('.css')) continue
            const css = String(file.source)
            for (const rule of css.split('}')) {
              if (
                /color-mix\(/i.test(rule) ||
                (/\d+dvh/.test(rule) && !/100vh.*100dvh/s.test(rule))
              ) {
                this.error('Unsupported mobile CSS in ' + file.fileName + ': ' + rule.slice(-160))
              }
            }
          }
        },
      },
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg'],
        manifest: {
          id: base,
          start_url: base,
          scope: base,
          name: 'FolioTip · 叶笺',
          short_name: 'FolioTip',
          description:
            'FolioTip · 叶笺是一款离线优先的 Markdown 写作与精读笔记应用，支持云同步与私有图床。',
          theme_color: '#faf8f3',
          background_color: '#faf8f3',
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
