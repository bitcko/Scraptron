import { join } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': join(import.meta.dirname, 'src') } },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // Whole-screen tests click through several dialogs and dropdowns; on a busy machine the 5s default is too tight.
    testTimeout: 15_000,
    // Only the stylesheet's own text is needed (the theme test reads it).
    css: { include: [/src\/index\.css/, /src\/ui\/tokens\.css/] },
  },
})
