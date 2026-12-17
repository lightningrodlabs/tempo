import 'temporal-polyfill/global';
import './app.css';
import App from './App.svelte';

// Dev only: send [Tempo] log lines to the dev server, which writes them to a file (see vite.config.ts).
if (import.meta.env.DEV) {
  const url = `${location.origin}/__tempo_log`;
  for (const level of ['info', 'warn', 'error'] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      original(...args);
      if (typeof args[0] !== 'string' || !args[0].startsWith('[Tempo]')) return;
      const text = args.map((a) => (typeof a === 'string' ? a : a instanceof Error ? a.message : JSON.stringify(a))).join(' ');
      fetch(url, { method: 'POST', body: `${level} ${text}` }).catch(() => {});
    };
  }
}

const app = new App({
  target: document.getElementById('app')!,
});

export default app;
