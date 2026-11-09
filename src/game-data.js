'use strict';

function normalize(value) {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function readGame(value) {
  const limits = { id: 100, sport: 8, league: 60, team1: 80, team2: 80, date: 10, notes: 500 };
  const game = {};
  for (const [key, limit] of Object.entries(limits)) {
    const field = value?.[key];
    if (typeof field !== 'string' || field.trim().length > limit || (!field.trim() && key !== 'notes')) {
      throw new Error('Each game needs a sport, league, two teams, and a valid date.');
    }
    game[key] = field.trim();
  }
  const date = new Date(`${game.date}T00:00:00Z`);
  if (!['Hockey', 'Soccer'].includes(game.sport) || !/^\d{4}-\d{2}-\d{2}$/.test(game.date) ||
      game.date < '1800-01-01' || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== game.date) {
    throw new Error('Choose a supported sport and a valid game date.');
  }
  const first = normalize(game.team1);
  const second = normalize(game.team2);
  if (!first || !second || first === second) throw new Error('Enter two different team names.');
  return game;
}

function matchKey(game) {
  return JSON.stringify([game.sport, game.date, ...[normalize(game.team1), normalize(game.team2)].sort()]);
}
