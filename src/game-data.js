'use strict';

function normalize(value) {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '1800-01-01') return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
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
  if (!['Hockey', 'Soccer'].includes(game.sport) || !validDate(game.date)) {
    throw new Error('Choose a supported sport and a valid game date.');
  }
  const first = normalize(game.team1);
  const second = normalize(game.team2);
  if (!first || !second || first === second) throw new Error('Enter two different team names.');
  game.status = value.status ?? 'watched';
  if (!['planned', 'watched', 'live', 'replay'].includes(game.status)) throw new Error('Choose a valid game status.');
  game.watchedOn = game.status === 'replay' ? value.watchedOn : null;
  if (game.status === 'replay' && (!validDate(game.watchedOn) || game.watchedOn < game.date)) {
    throw new Error('Enter a watch date on or after the game date.');
  }
  game.plannedOn = game.status === 'planned' && value.plannedOn ? value.plannedOn : null;
  if (game.plannedOn !== null && (!validDate(game.plannedOn) || game.plannedOn < game.date)) {
    throw new Error('Enter a planned watch date on or after the game date.');
  }
  return game;
}

function matchKey(game) {
  return JSON.stringify([game.sport, game.date, ...[normalize(game.team1), normalize(game.team2)].sort()]);
}
