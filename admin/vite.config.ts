import path from 'path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { inspectAttr } from 'kimi-plugin-inspect-react'

export default defineConfig({
  base: './',
  plugins: [inspectAttr(), react(), viteSingleFile()],
  server: { port: 3000 },
  build: {
    cssCodeSplit: false,
    assetsInlineLimit: 100000000,
    rollupOptions: {
      input: path.resolve(__dirname, 'FinAnalyst_Admin.html'),
      output: { inlineDynamicImports: true },
    },
  },
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
})
