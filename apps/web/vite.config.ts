import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

const { API_PROXY_TARGET } = loadEnv('development', '.', 'API_');

export default defineConfig({
  plugins: [react({ babel: { plugins: ['babel-plugin-react-compiler'] } })],
  server: {
    proxy: { '/api': API_PROXY_TARGET || 'http://127.0.0.1:8000' },
  },
});
