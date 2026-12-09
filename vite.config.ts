import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

function tawoosFirestoreTelemetryPlugin() {
  const shimPath = path.resolve(__dirname, 'src/utils/firestoreTelemetryShim.js');
  return {
    name: 'tawoos-firestore-telemetry',
    enforce: 'pre' as const,
    resolveId(source: string, importer?: string) {
      if (source === 'firebase/firestore' && importer) {
        const cleanImporter = importer.split('?')[0].split('#')[0];
        if (!cleanImporter.includes('node_modules') && path.resolve(cleanImporter) !== shimPath) {
          return shimPath;
        }
      }
      return null;
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [tawoosFirestoreTelemetryPlugin(), react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      proxy: {
        '/api/onesignal': {
          target: 'https://api.onesignal.com',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/onesignal/, ''),
        },
      },
    },
  };
});
