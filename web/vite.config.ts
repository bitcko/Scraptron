import { join } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const API = `http://127.0.0.1:${process.env.SCRAPTRON_PORT ?? 4780}`

// The page signs in with a cookie. It never carries the local token (~/.scraptron/token): that would sign
// anyone who opens the page in as the owner.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': join(import.meta.dirname, 'src') } },
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': { target: API, changeOrigin: true } },
  },
  build: { chunkSizeWarningLimit: 1500 },
})
