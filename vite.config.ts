import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { ffmpegPlugin } from './server/ffmpegPlugin';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), ffmpegPlugin()],
  server: {
    port: 5173,
    strictPort: false,
  },
});
