import { mkdir, readFile, writeFile } from 'node:fs/promises';

const [html, shared, catalog, app, worker, hosting] = await Promise.all(
  ['src/index.html', 'src/game-data.js', 'src/catalog.js', 'src/app.js', 'src/worker.js', '.openai/hosting.json']
    .map(path => readFile(new URL(path, import.meta.url), 'utf8')),
);

const pages = {
  '/': { contentType: 'text/html; charset=utf-8', body: html },
  '/app.js': { contentType: 'text/javascript; charset=utf-8', body: `${shared}\n${catalog}\n${app}` },
};

await mkdir(new URL('dist/server/', import.meta.url), { recursive: true });
await mkdir(new URL('dist/.openai/', import.meta.url), { recursive: true });
await writeFile(new URL('dist/server/index.js', import.meta.url), `${shared}\nconst pages = ${JSON.stringify(pages)};\n${worker}`);
await writeFile(new URL('dist/.openai/hosting.json', import.meta.url), hosting);
