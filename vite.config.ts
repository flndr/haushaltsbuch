import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true },
  server: {
    host: true,
    port: 5173,
    // Host nicht umschreiben: Der Server lässt schreibende Anfragen nur zu, wenn Origin und Host gleich sind
    // (`sameOriginWrites`). Die Kurzform `'/api': 'http://…'` setzt in Vite `changeOrigin: true`.
    proxy: { '/api': { target: 'http://localhost:3000', changeOrigin: false } },
  },
})
