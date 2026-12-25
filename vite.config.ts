import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const api = process.env['LUMENBOARD_API'] ?? 'http://127.0.0.1:41700'

export default defineConfig({
  root: 'web',
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 41701,
    strictPort: true,
    proxy: { '/api': { target: api, changeOrigin: true, headers: { origin: api } } },
  },
  build: { outDir: '../dist/web', emptyOutDir: true, assetsInlineLimit: 0 },
})
