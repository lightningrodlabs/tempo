import { internalIpV4Sync } from "internal-ip";
import { appendFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { version, dnaVersion } from './package.json';

/** Dev only: writes the applet's [Tempo] log lines to a file, because Moss hides the iframe console. */
const devLog = (): Plugin => ({
  name: 'tempo-dev-log',
  configureServer(server) {
    const file = process.env.TEMPO_DEV_LOG ?? '/tmp/tempo-dev.log';
    server.middlewares.use('/__tempo_log', (req, res) => {
      const from = req.socket.remoteAddress;
      if (from !== '127.0.0.1' && from !== '::1' && from !== '::ffff:127.0.0.1') {
        res.statusCode = 403;
        res.end('forbidden');
        return;
      }
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        appendFileSync(file, `${new Date().toISOString()} ${body}\n`);
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.end('ok');
      });
    });
  },
});

// https://vitejs.dev/config/
export default defineConfig({
  server: {
    host: "0.0.0.0",
    port: 1420,
    strictPort: true,
    hmr: {
      protocol: "ws",
      host: internalIpV4Sync(),
      port: 1421,
    },
    watch: {
      ignored: ['**/node_modules/**', '**/dist/**', '**/.git/**'],
    }
  },
  plugins: [svelte(), devLog()],
  resolve: {
    dedupe: [
      'lit',
      '@lit/context',
      '@lit/localize',
      '@shoelace-style/shoelace',
      '@theweave/api',
      '@holochain-open-dev/elements',
      '@holochain-open-dev/profiles',
      '@holochain-open-dev/stores',
      '@holochain-open-dev/utils',
      '@holochain/client',
    ],
  },
  build: {
    minify: false
  },
  define: {
    '__APP_VERSION__': JSON.stringify(version),
    '__DNA_VERSION__': JSON.stringify(dnaVersion)
  }
});
