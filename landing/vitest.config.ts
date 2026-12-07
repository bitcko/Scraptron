import { join } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@/': join(import.meta.dirname, '/'),
      '@office': join(import.meta.dirname, '../web/src/features/office/scene'),
      three: join(import.meta.dirname, 'node_modules/three'),
    },
  },
  test: { include: ['lib/**/*.test.ts', 'app/**/*.test.tsx'] },
})
