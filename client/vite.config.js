import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Like a receptionist forwarding calls: any request to /api/... that reaches the
    // Vite dev server (port 5173) is passed on to our Express server (port 5000).
    // The browser thinks it's all one website, so login cookies just work and we need no CORS.
    // 127.0.0.1 instead of "localhost": on this PC "localhost" can mean the IPv6 address,
    // where nothing is listening.
    proxy: {
      '/api': 'http://127.0.0.1:5000',
    },
  },
})
