import { defineConfig } from 'vite';

// Relative base so the build works from any static host sub-path
// (GitHub Pages, S3, Netlify, Cloudflare Pages, a plain folder...).
export default defineConfig({
  base: './',
  build: { target: 'es2022', sourcemap: true },
});
