import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  base: '/',
  plugins: [
    react(),
    tailwindcss(),
  ],
  // Add this block right here:
  worker: {
    format: 'es'
  },
  envDir: '../',
  server: {
    host: true,
    port: 5173,
    allowedHosts: [
      '.apcorp.binaryabyss.com'
    ],
    proxy: {
      '/api': {
        target: 'http://localhost:3000', 
        changeOrigin: true,
        secure: false,
      }
    }
  },
})