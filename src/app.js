'use strict';

const storageKey = 'seen-it-game-log-v1';
const leagues = {
  Hockey: ['NHL', 'AHL', 'PWHL', 'IIHF', 'NCAA', 'CHL'],
  Soccer: ['Premier League', 'UEFA Champions League', 'FIFA World Cup', 'MLS', 'Canadian Premier League', 'La Liga', 'Liga MX', 'NWSL'],
};
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
const $ = (selector) => document.querySelector(selector);
const editor = $('#editor');
const form = $('#game-form');
const fields = form.elements;
const search = $('#search');
const gameList = $('#games');
const backup = $('#backup');
const backupFile = $('#backup-file');
const deleteDialog = $('#delete-dialog');
const filters = [...document.querySelectorAll('[data-sport]')];

let games = [];
let activeSport = 'all';
let editingGame = null;
let deletingGame = null;
let toastTimer;
let loading = false;
let writing = false;
let ready = false;
let failed = false;
let writeVersion = 0;

function decodeBackup(value) {
  if (value?.version !== 1 || !Array.isArray(value.games)) throw new Error('Choose a Seen It backup file.');
  const decoded = value.games.map(game => readGame(game?.sport === 'Football' ? { ...game, sport: 'Soccer' } : game));
  if (new Set(decoded.map(game => game.id)).size !== decoded.length) throw new Error('This backup contains duplicate IDs.');
  return decoded;
}

async function requestGames(path = '/api/games', body) {
  const options = body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  };
  const response = await fetch(path, options);
  if (!response.headers.get('Content-Type')?.includes('application/json')) {
    throw new Error('Could not reach your synced log. Reload the page and try again.');
  }
  const result = await response.json();
  if (!response.ok) {
    const message = result.duplicate
      ? `Already watched: ${matchup(result.duplicate)} on ${displayDate(result.duplicate.date)}.`
      : result.error;
    throw Object.assign(new Error(message), { status: response.status });
  }
  return result;
}

function displaySyncedGames(next) {
  games = next;
  ready = true;
  failed = false;
  $('#sync-status').textContent = 'Synced to your account';
  render();
}

async function writeGames(action) {
  writing = true;
  writeVersion++;
  try { return await action(); }
  finally { writing = false; }
}

async function importGames(incoming, legacy = false) {
  let added = 0;
  for (let index = 0; index < incoming.length; index += 50) {
    const result = await requestGames('/api/games/import', { games: incoming.slice(index, index + 50), legacy });
    added += result.added;
  }
  return added;
}

async function migrateBrowserLog() {
  let raw;
  try { raw = localStorage.getItem(storageKey); }
  catch { return; }
  if (raw === null) return;
  let oldGames;
  try { oldGames = decodeBackup(JSON.parse(raw)); }
  catch { toast('The older browser log could not be read. Its data is still in this browser.'); return; }
  await importGames(oldGames, true);
  try {
    if (localStorage.getItem(storageKey) === raw) localStorage.removeItem(storageKey);
  } catch { /* Import can safely be retried if browser storage is unavailable. */ }
}

function displayDate(date) {
  return dateFormat.format(new Date(`${date}T00:00:00Z`));
}

function matchup(game) {
  return `${game.team1} vs. ${game.team2}`;
}

function matchesFilter(game) {
  if (activeSport !== 'all' && game.sport !== activeSport) return false;
  const query = normalize(search.value);
  if (!query) return true;
  const haystack = normalize([matchup(game), game.sport, game.league, game.date, displayDate(game.date), game.notes].join(' '));
  return query.split(' ').every(word => haystack.includes(word));
}

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.classList.add('icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

function node(tag, className, label) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (label) element.textContent = label;
  return element;
}

function gameAction(label, glyph, game, action) {
  const button = node('button', 'icon-button');
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', `${label} ${matchup(game)} (${displayDate(game.date)})`);
  button.append(icon(glyph));
  button.addEventListener('click', () => action(game));
  return button;
}

function gameRow(game) {
  const row = node('li', 'game');
  const mark = node('span', 'stat-icon');
  mark.append(icon(game.sport === 'Hockey' ? 'puck' : 'ball'));
  const details = node('div');
  const meta = node('div', 'game-meta', `${game.sport} · ${game.league} ·`);
  const date = node('time', null, displayDate(game.date));
  date.dateTime = game.date;
  meta.append(date);
  details.append(meta, node('h3', null, matchup(game)));
  if (game.notes) details.append(node('p', null, game.notes));
  const actions = node('div', 'game-actions');
  actions.append(gameAction('Edit', 'edit', game, openEditor), gameAction('Remove', 'trash', game, confirmDelete));
  row.append(mark, details, actions);
  return row;
}

function render() {
  const hockey = games.filter(game => game.sport === 'Hockey').length;
  $('#count-all').textContent = games.length;
  $('#count-hockey').textContent = hockey;
  $('#count-soccer').textContent = games.length - hockey;
  for (const filter of filters) filter.setAttribute('aria-pressed', String(filter.dataset.sport === activeSport));
  const visible = games.filter(matchesFilter).sort((first, second) => second.date.localeCompare(first.date));
  gameList.replaceChildren(...visible.map(gameRow));
  gameList.hidden = visible.length === 0;
  $('#empty').hidden = visible.length !== 0;
  const hasGames = games.length > 0;
  if (!ready) {
    $('#empty-title').textContent = failed ? 'Could not load your watch history' : 'Loading your watch history';
    $('#empty-copy').textContent = failed ? 'Check your connection and try again.' : 'Connecting to your account…';
    $('#empty-action').textContent = 'Try again';
    $('#empty-action').hidden = !failed;
  } else {
    $('#empty-title').textContent = hasGames ? 'No matching games' : 'No games logged yet';
    $('#empty-copy').textContent = hasGames ? 'Try a different search or show all games.' : 'Add a game you’ve watched to start your history.';
    $('#empty-action').textContent = hasGames ? 'Clear filters' : 'Log your first game';
    $('#empty-action').hidden = false;
  }
  $('#result-count').textContent = `${visible.length} ${visible.length === 1 ? 'game' : 'games'} shown`;
}

function resetFilters() {
  activeSport = 'all';
  search.value = '';
}

function updateLeagueOptions() {
  $('#leagues').replaceChildren(...leagues[fields.sport.value].map(league => new Option(league, league)));
  fields.league.placeholder = `e.g. ${leagues[fields.sport.value][0]}`;
  fields.team1.placeholder = fields.sport.value === 'Hockey' ? 'e.g. Maple Leafs' : 'Enter a team';
  fields.team2.placeholder = fields.sport.value === 'Hockey' ? 'e.g. Canadiens' : 'Enter an opponent';
}

function showNotice(message) {
  const notice = $('#form-notice');
  notice.textContent = message;
  notice.hidden = !message;
}

function openEditor(game) {
  if (writing) return;
  if (!ready) { toast('Connect to your account before logging a game.'); void refresh(); return; }
  form.reset();
  editingGame = game ?? null;
  $('#editor-title').textContent = game ? 'Edit watched game' : 'Log a game';
  fields.sport.value = game?.sport ?? (activeSport === 'Soccer' ? 'Soccer' : 'Hockey');
  if (game) {
    for (const key of ['league', 'team1', 'team2', 'date', 'notes']) fields[key].value = game[key];
  }
  updateLeagueOptions();
  showNotice('');
  editor.showModal();
}

function toast(message, persistent = false) {
  const status = $('#toast');
  clearTimeout(toastTimer);
  status.textContent = message;
  status.hidden = false;
  if (!persistent) toastTimer = setTimeout(() => { status.hidden = true; }, 4800);
}

function confirmDelete(game) {
  if (writing) return;
  deletingGame = game;
  deleteDialog.returnValue = 'cancel';
  $('#delete-message').textContent = `${matchup(game)} · ${displayDate(game.date)}`;
  deleteDialog.showModal();
}

for (const button of document.querySelectorAll('[data-add]')) button.addEventListener('click', () => openEditor());
for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => { if (!writing) editor.close(); });
}
editor.addEventListener('cancel', event => { if (writing) event.preventDefault(); });
for (const button of filters) button.addEventListener('click', () => { activeSport = button.dataset.sport; render(); });
search.addEventListener('input', render);
$('#empty-action').addEventListener('click', () => {
  if (!ready) { void refresh(); return; }
  if (!games.length) { openEditor(); return; }
  resetFilters();
  render();
  search.focus();
});
form.addEventListener('input', () => showNotice(''));
fields.sport.addEventListener('change', updateLeagueOptions);

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (writing) return;
  let game;
  try {
    game = readGame({ ...Object.fromEntries(new FormData(form)), id: editingGame?.id ?? crypto.randomUUID() });
  } catch (error) {
    showNotice(error.message);
    return;
  }
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    const { games: next } = await writeGames(() => requestGames('/api/games', {
      action: editingGame ? 'edit' : 'create', game, revision: editingGame?.revision,
    }));
    if (!matchesFilter(game)) resetFilters();
    displaySyncedGames(next);
    editor.close();
    toast(editingGame ? 'Watched game updated.' : 'Game logged as watched.');
    $('[data-add]').focus();
  } catch (error) {
    showNotice(error.status === 409 ? error.message : 'Could not save the game. Check your connection and try again.');
    if (error.status === 409) void refresh();
  } finally {
    submit.disabled = false;
  }
});

deleteDialog.addEventListener('close', async () => {
  if (deleteDialog.returnValue !== 'remove' || writing) return;
  try {
    const { games: next } = await writeGames(() => requestGames('/api/games', {
      action: 'remove', id: deletingGame.id, revision: deletingGame.revision,
    }));
    displaySyncedGames(next);
    toast('Game removed from your log.');
    search.focus();
  } catch (error) {
    toast(error.status === 409 ? error.message : 'Could not remove the game. Try again.');
    if (error.status === 409) void refresh();
  }
});

$('#export').addEventListener('click', () => {
  backup.open = false;
  try {
    if (!ready) { toast('Load your game log before exporting it.'); return; }
    const contents = JSON.stringify({ version: 1, games: games.map(readGame) }, null, 2);
    const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }));
    const link = node('a');
    link.href = url;
    link.download = 'seen-it-game-log.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Backup downloaded.');
  } catch {
    toast('The browser could not export this backup.');
  }
});

$('#import').addEventListener('click', () => { backup.open = false; backupFile.click(); });
backupFile.addEventListener('change', async () => {
  const file = backupFile.files[0];
  backupFile.value = '';
  if (!file) return;
  let incoming;
  try {
    incoming = decodeBackup(JSON.parse(await file.text()));
  } catch {
    toast('This file is not a valid Seen It backup.');
    return;
  }
  if (!ready || writing) { toast('Wait for your game log to finish syncing, then try the import again.'); return; }
  try {
    const { added, next } = await writeGames(async () => {
      const added = await importGames(incoming);
      const { games: next } = await requestGames();
      return { added, next };
    });
    if (added) resetFilters();
    displaySyncedGames(next);
    toast(added ? `Imported ${added} ${added === 1 ? 'game' : 'games'} from backup.` : 'This backup has no new games to add.');
  } catch {
    toast('The import was interrupted. You can retry with the same file.');
    void refresh();
  }
});

async function refresh() {
  if (loading || writing) return;
  loading = true;
  const startedAt = writeVersion;
  try {
    await migrateBrowserLog();
    const result = await requestGames();
    if (startedAt === writeVersion) displaySyncedGames(result.games);
  } catch {
    if (startedAt === writeVersion) {
      failed = true;
      $('#sync-status').textContent = 'Sync unavailable';
      render();
    }
  } finally {
    loading = false;
  }
}

window.addEventListener('focus', refresh);
window.addEventListener('online', refresh);
render();
void refresh();
