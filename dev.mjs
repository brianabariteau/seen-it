import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

await import('./build.mjs');
const { default: worker } = await import('./dist/server/index.js');
const sqlite = new DatabaseSync(fileURLToPath(new URL('.seen-it-dev.sqlite', import.meta.url)));
if (!sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'watched_games'").get()) {
  sqlite.exec(await readFile(new URL('drizzle/0000_watched_games.sql', import.meta.url), 'utf8'));
}

const DB = {
  prepare(sql) {
    const statement = sqlite.prepare(sql);
    return {
      bind(...values) {
        return {
          first: () => statement.get(...values),
          all: () => ({ results: statement.all(...values) }),
          run: () => ({ meta: statement.run(...values) }),
        };
      },
    };
  },
  batch(statements) {
    sqlite.exec('BEGIN');
    try {
      const results = statements.map(statement => statement.run());
      sqlite.exec('COMMIT');
      return results;
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  },
};

const port = Number(process.argv[2] ?? 4173);
createServer(async (incoming, outgoing) => {
  try {
    const headers = new Headers(incoming.headers);
    headers.set('oai-authenticated-user-id', 'local-preview');
    const options = { headers, method: incoming.method };
    if (!['GET', 'HEAD'].includes(incoming.method)) Object.assign(options, { body: incoming, duplex: 'half' });
    const request = new Request(`http://${incoming.headers.host}${incoming.url}`, options);
    const response = await worker.fetch(request, { DB });
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    outgoing.writeHead(500).end('Preview request failed.');
  }
}).listen(port, '127.0.0.1', () => console.log(`Local URL http://127.0.0.1:${port}/`));
