import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/auth': 'http://localhost:3000',
      '/ammo': 'http://localhost:3000',
      '/weapons': 'http://localhost:3000',
      '/photos': 'http://localhost:3000',
      '/documents': 'http://localhost:3000',
      '/ranges': 'http://localhost:3000',
      '/export': 'http://localhost:3000',
      '/import': 'http://localhost:3000',
    },
  },
})
