import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// `vite build --mode pages` makes the static GitHub Pages demo: served from /InvoiceExtractor/
// and extracting inside the browser (VITE_STATIC) because Pages can't run server.js.
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  base: mode === 'pages' ? '/InvoiceExtractor/' : '/',
  define: mode === 'pages' ? { 'import.meta.env.VITE_STATIC': JSON.stringify('1') } : {},
}))
