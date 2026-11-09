const columns = 'id, sport, league, team1, team2, game_date AS date, notes, revision, status, watched_on AS watchedOn, planned_on AS plannedOn';
const insertColumns = 'owner_id, id, sport, league, team1, team2, game_date, notes, match_key, status, watched_on, planned_on';

function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

function gameValues(game) {
  return [game.sport, game.league, game.team1, game.team2, game.date, game.notes, matchKey(game)];
}

async function gameList(db, owner, includePlanned) {
  const { results } = await db.prepare(`SELECT ${columns} FROM watched_games
    WHERE owner_id = ? AND deleted = 0 AND (? = 1 OR status <> 'planned')`)
    .bind(owner, Number(includePlanned)).all();
  return results;
}

async function conflict(db, owner, game) {
  const duplicate = await db.prepare(`SELECT ${columns} FROM watched_games
    WHERE owner_id = ? AND match_key = ? AND id <> ? AND deleted = 0`)
    .bind(owner, matchKey(game), game.id).first();
  if (duplicate?.status === 'planned') return json({ error: 'This game is already planned. Open Calendar to mark it as seen.' }, 409);
  if (duplicate) return json({ error: 'This game is already in your log.', duplicate }, 409);
  return json({ error: 'This entry changed in another browser. Reopen it to see the latest version.' }, 409);
}

async function handleGames(request, url, db, owner) {
  const includePlanned = url.searchParams.get('view') === 'all';
  if (request.method === 'GET' && url.pathname === '/api/games') {
    return json({ games: await gameList(db, owner, includePlanned) });
  }
  if (request.method !== 'POST' || !['/api/games', '/api/games/import'].includes(url.pathname)) {
    return json({ error: 'Route unavailable.' }, 404);
  }
  const origin = request.headers.get('Origin');
  if (request.headers.get('Sec-Fetch-Site') === 'cross-site' || (origin && origin !== url.origin)) {
    return json({ error: 'Open Seen It directly to update your log.' }, 403);
  }
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) {
    return json({ error: 'Expected JSON.' }, 415);
  }
  let input;
  try {
    const body = await request.text();
    if (body.length > 150000) return json({ error: 'This update is too large.' }, 413);
    input = JSON.parse(body);
  } catch {
    return json({ error: 'This update could not be read.' }, 400);
  }

  if (url.pathname === '/api/games/import') {
    if (!Array.isArray(input?.games) || input.games.length < 1 || input.games.length > 50) {
      return json({ error: 'Import up to 50 games at a time.' }, 400);
    }
    let games;
    try { games = input.games.map(readGame); }
    catch (error) { return json({ error: error.message }, 400); }
    // Old browser copies should never restore a game removed from the account.
    const skipRemoved = input.legacy === true;
    const statements = games.map(game => db.prepare(`INSERT INTO watched_games (${insertColumns})
      SELECT ?, COALESCE((SELECT ? FROM watched_games WHERE owner_id = ? AND id = ? AND deleted = 1 AND ? = 0), ?),
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (
        SELECT 1 FROM watched_games WHERE owner_id = ? AND match_key = ? AND (deleted = 0 OR ? = 1)
      ) ON CONFLICT DO NOTHING`)
      .bind(owner, crypto.randomUUID(), owner, game.id, Number(skipRemoved), game.id,
        ...gameValues(game), game.status, game.watchedOn, game.plannedOn, owner, matchKey(game), Number(skipRemoved)));
    const results = await db.batch(statements);
    return json({ added: results.reduce((total, result) => total + result.meta.changes, 0) });
  }

  if (!['create', 'edit', 'remove'].includes(input?.action)) return json({ error: 'Unknown update.' }, 400);
  if (input.action !== 'create' && (!Number.isInteger(input.revision) || input.revision < 1)) {
    return json({ error: 'Reopen the game to see the latest version.' }, 400);
  }
  if (input.action === 'remove') {
    if (typeof input.id !== 'string' || !input.id || input.id.length > 100) return json({ error: 'Invalid game.' }, 400);
    const result = await db.prepare(`UPDATE watched_games SET deleted = 1, league = '', team1 = '', team2 = '',
      notes = '', watched_on = NULL, planned_on = NULL, revision = revision + 1
      WHERE owner_id = ? AND id = ? AND revision = ? AND deleted = 0 AND (? = 1 OR status <> 'planned')`)
      .bind(owner, input.id, input.revision, Number(includePlanned)).run();
    if (!result.meta.changes) {
      const stillActive = await db.prepare('SELECT id FROM watched_games WHERE owner_id = ? AND id = ? AND deleted = 0')
        .bind(owner, input.id).first();
      if (stillActive) return json({ error: 'This entry changed in another browser. Review it before removing it.' }, 409);
    }
  } else {
    let game;
    try { game = readGame(input.game); }
    catch (error) { return json({ error: error.message }, 400); }
    if (input.action === 'create') {
      const result = await db.prepare(`INSERT INTO watched_games (${insertColumns})
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`)
        .bind(owner, game.id, ...gameValues(game), game.status, game.watchedOn, game.plannedOn).run();
      if (!result.meta.changes) return conflict(db, owner, game);
    } else {
      // Preserve viewing details when a browser still has the previous editor open.
      const status = input.game.status === undefined ? null : game.status;
      const result = await db.prepare(`UPDATE watched_games SET sport = ?, league = ?, team1 = ?, team2 = ?,
        game_date = ?, notes = ?, match_key = ?, status = COALESCE(?, status),
        watched_on = CASE WHEN ? IS NULL THEN watched_on ELSE ? END, planned_on = ?, revision = revision + 1
        WHERE owner_id = ? AND id = ? AND revision = ? AND deleted = 0
        AND (? IS NOT NULL OR (status <> 'planned' AND (watched_on IS NULL OR watched_on >= ?))) AND NOT EXISTS (
          SELECT 1 FROM watched_games WHERE owner_id = ? AND match_key = ? AND id <> ? AND deleted = 0
        )`).bind(...gameValues(game), status, status, game.watchedOn, game.plannedOn, owner, game.id, input.revision,
          status, game.date, owner, matchKey(game), game.id).run();
      if (!result.meta.changes) return conflict(db, owner, game);
    }
  }
  return json({ games: await gameList(db, owner, includePlanned) });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      const owner = request.headers.get('oai-authenticated-user-id');
      if (!owner) return json({ error: 'Sign in to sync your game log.' }, 401);
      try { return await handleGames(request, url, env.DB, owner); }
      catch (error) {
        console.error('Game log database request failed', error.message);
        return json({ error: 'Could not reach your synced log. Try again in a moment.' }, 503);
      }
    }
    const page = Object.hasOwn(pages, url.pathname) ? pages[url.pathname] : null;
    if (!page || !['GET', 'HEAD'].includes(request.method)) return new Response('Page unavailable.', { status: 404 });
    return new Response(request.method === 'HEAD' ? null : page.body, {
      headers: { 'Content-Type': page.contentType, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' },
    });
  },
};
