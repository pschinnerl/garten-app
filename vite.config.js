import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

export default defineConfig({
  build: { target: 'es2020' },
  // Versionsnummer aus package.json und Baudatum werden beim Bauen in die App übernommen (Anzeige unter „Mehr“).
  define: { __APP_VERSION__: JSON.stringify(version), __BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10)) }
});
