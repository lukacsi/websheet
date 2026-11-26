import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { PREVIEW_BFF_ORIGIN, PREVIEW_PORTS } from './server/preview/config';

const cap = process.env.WEBSHEET_PREVIEW_CAP ?? '';
if (!/^[A-Za-z0-9_-]{16,128}$/.test(cap)) {
  throw new Error('WEBSHEET_PREVIEW_CAP is required for the isolated preview web server');
}

// The preview browser may only proxy to its own BFF. Do not make this env-driven.
const proxyTarget = process.env.WEBSHEET_PREVIEW_BFF_ORIGIN ?? PREVIEW_BFF_ORIGIN;
if (proxyTarget !== PREVIEW_BFF_ORIGIN) {
  throw new Error('The preview web server may only proxy to 127.0.0.1:4179');
}

const previewMetaPlugin: Plugin = {
  name: 'websheet-preview-meta',
  transformIndexHtml() {
    return [
      {
        tag: 'meta',
        attrs: { name: 'websheet-preview-cap', content: cap },
        injectTo: 'head-prepend',
      },
      {
        tag: 'meta',
        attrs: { name: 'websheet-preview-ai', content: 'not_configured' },
        injectTo: 'head-prepend',
      },
    ];
  },
};

export default defineConfig({
  plugins: [react(), previewMetaPlugin],
  define: {
    'import.meta.env.VITE_WEBSHEET_PREVIEW': JSON.stringify('1'),
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: '127.0.0.1',
    port: PREVIEW_PORTS.web,
    strictPort: true,
    proxy: {
      '/api': {
        target: PREVIEW_BFF_ORIGIN,
        changeOrigin: true,
        ws: false,
      },
    },
  },
  // Keep the documented preview origin visible to tooling and human operators.
  preview: {
    host: '127.0.0.1',
    port: PREVIEW_PORTS.web,
    strictPort: true,
  },
});
