import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // polling watcher: file edits via tools sometimes miss inotify events
    watch: { usePolling: true, interval: 300 },
    proxy: {
      // Forward API calls to the Node backend during development.
      '/api': 'http://localhost:8787',
    },
  },
})
