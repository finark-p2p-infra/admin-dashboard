import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The local HTTPS host supplies navigation and session responses. Never start
// the business dashboard's development server or preview proxies for this build.
export default defineConfig(({ command }) => {
  if (command !== 'build') throw new Error('Use the isolated account build with the local HTTPS host.');
  return {
    root: 'account',
    publicDir: false,
    envDir: false,
    plugins: [react()],
  };
});
