import { fileURLToPath, URL } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'

// The backend API (Express + Socket.IO) runs on this address during development.
const BACKEND_URL = 'http://localhost:5000'

// https://vite.dev/config/
export default defineConfig({
  devtools: {
    // Remove this `apply` property to enable devtools for build as well
    apply: 'serve',
  },
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    // Small files are put into the CSS as data: addresses, which the pages' security policy does
    // not allow for fonts (backend lib/frontend.ts). KaTeX has one that small.
    assetsInlineLimit: (file) => (/\.(woff2?|ttf)$/.test(file) ? false : undefined),
  },
  server: {
    // The backend's development CORS and invitation links expect exactly this port.
    port: 5173,
    strictPort: true,
    // Same-origin in development: the browser only ever talks to localhost:5173, so the
    // refresh cookie (path /api/auth) and Socket.IO need no cross-origin setup.
    proxy: {
      '/api': { target: BACKEND_URL },
      '/socket.io': { target: BACKEND_URL, ws: true },
    },
  },
})
