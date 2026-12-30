import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'jsdom',
    globals: false,
    // Node 26 exposes a storage getter without a backing file, shadowing jsdom.
    poolOptions: {
      forks: {
        execArgv: 'localStorage' in globalThis
          ? ['--no-experimental-webstorage']
          : [],
      },
    },
    css: { include: [/\.css\?raw$/] },
  },
})
