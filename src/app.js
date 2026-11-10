'use strict';

const storageKey = 'seen-it-game-log-v1';
const leagues = {
  Hockey: ['NHL', 'AHL', 'PWHL', 'IIHF', 'NCAA', 'CHL'],
  Soccer: ['Premier League', 'UEFA Champions League', 'FIFA World Cup', 'MLS', 'Canadian Premier League', 'La Liga', 'Liga MX', 'NWSL'],
};
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
const dayFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeZone: 'UTC' });
const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
const weekdayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' });
const $ = (selector) => document.querySelector(selector);
const editor = $('#editor');
const form = $('#game-form');
const fields = form.elements;
const search = $('#search');
const gameList = $('#games');
const backup = $('#backup');
const backupFile = $('#backup-file');
const deleteDialog = $('#delete-dialog');
const seenDialog = $('#seen-dialog');
const seenForm = $('#seen-form');
const calendar = $('#calendar-view');
const calendarGrid = $('#calendar-grid');
const filters = [...document.querySelectorAll('[data-sport]')];

let games = [];
let activeSport = 'all';
let editingGame = null;
let editorStatus = 'watched';
let deletingGame = null;
let seeingGame = null;
let selectedDay = todayDate();
let toastTimer;
let loading = false;
let writing = false;
let ready = false;
let failed = false;
let writeVersion = 0;

function decodeBackup(value) {
  if (![1, 2].includes(value?.version) || !Array.isArray(value.games)) throw new Error('Choose a Seen It backup file.');
  const decoded = value.games.map(game => readGame(game?.sport === 'Football' ? { ...game, sport: 'Soccer' } : game));
  if (new Set(decoded.map(game => game.id)).size !== decoded.length) throw new Error('This backup contains duplicate IDs.');
  return decoded;
}

async function requestGames(path = '/api/games', body) {
  const options = body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  };
  const response = await fetch(`${path}?view=all`, options);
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
  return dateFormat.format(utcDate(date));
}

function utcDate(date) {
  return new Date(`${date}T00:00:00Z`);
}

function todayDate() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function calendarDate(game) {
  return game.watchedOn ?? game.plannedOn ?? game.date;
}

function matchup(game) {
  return `${game.team1} vs. ${game.team2}`;
}

function matchesFilter(game) {
  if (activeSport !== 'all' && game.sport !== activeSport) return false;
  const query = normalize(search.value);
  if (!query) return true;
  const watchDate = game.watchedOn ? `${game.watchedOn} ${displayDate(game.watchedOn)}` : '';
  const haystack = normalize([matchup(game), game.sport, game.league, game.date, displayDate(game.date), watchDate, game.notes].join(' '));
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

function gameRow(game, inCalendar = false) {
  const planned = game.status === 'planned';
  const row = node('li', planned ? 'game planned' : 'game');
  const mark = node('span', 'stat-icon');
  mark.append(icon(game.sport === 'Hockey' ? 'puck' : 'ball'));
  const details = node('div');
  const showPlayed = game.status === 'replay' || (planned && game.plannedOn && game.plannedOn !== game.date);
  const meta = node('div', 'game-meta', `${game.sport} · ${game.league} ·${showPlayed ? ' Game date' : ''}`);
  const date = node('time', null, displayDate(game.date));
  date.dateTime = game.date;
  meta.append(date);
  if (inCalendar) details.append(node('span', planned ? 'status-chip planned' : 'status-chip', planned ? 'Planned' : 'Watched'));
  details.append(meta, node('h3', null, matchup(game)));
  if (game.status === 'live') details.append(node('p', null, 'Watched live'));
  if (game.status === 'replay') details.append(node('p', null, `Watched later · ${displayDate(game.watchedOn)}`));
  if (game.notes) details.append(node('p', null, game.notes));
  const actions = node('div', 'game-actions');
  if (planned) {
    const seen = node('button', 'button', 'Mark as seen');
    seen.type = 'button';
    seen.setAttribute('aria-label', `Mark as seen: ${matchup(game)}`);
    seen.addEventListener('click', () => openSeen(game));
    actions.append(seen);
  }
  actions.append(gameAction('Edit', 'edit', game, openEditor), gameAction('Remove', 'trash', game, confirmDelete));
  row.append(mark, details, actions);
  return row;
}

function render() {
  const watched = games.filter(game => game.status !== 'planned');
  const hockey = watched.filter(game => game.sport === 'Hockey').length;
  $('#count-all').textContent = watched.length;
  $('#count-hockey').textContent = hockey;
  $('#count-soccer').textContent = watched.length - hockey;
  for (const filter of filters) filter.setAttribute('aria-pressed', String(filter.dataset.sport === activeSport));
  const visible = watched.filter(matchesFilter).sort((first, second) => calendarDate(second).localeCompare(calendarDate(first)));
  gameList.replaceChildren(...visible.map(game => gameRow(game)));
  gameList.hidden = visible.length === 0;
  $('#empty').hidden = visible.length !== 0;
  const hasGames = watched.length > 0;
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
  if (!calendar.hidden) renderCalendar();
}

function renderCalendar() {
  const first = utcDate(`${selectedDay.slice(0, 7)}-01`);
  const year = first.getUTCFullYear();
  const month = first.getUTCMonth();
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const offset = first.getUTCDay();
  const cells = Math.ceil((days + offset) / 7) * 7;
  const today = todayDate();
  const focusDay = document.activeElement?.dataset.day;
  const byDate = new Map();
  for (const game of games) {
    const date = calendarDate(game);
    if (!byDate.has(date)) byDate.set(date, []);
    byDate.get(date).push(game);
  }
  $('#calendar-month').textContent = monthFormat.format(first);
  $('#calendar-prev').disabled = year === 1800 && month === 0;
  $('#calendar-next').disabled = year === 9999 && month === 11;
  const buttons = [];
  for (let i = 0; i < cells; i++) {
    const day = i - offset + 1;
    if (day < 1 || day > days) {
      const blank = node('div', 'calendar-day outside-month');
      blank.setAttribute('aria-hidden', 'true');
      buttons.push(blank);
      continue;
    }
    const date = `${selectedDay.slice(0, 7)}-${String(day).padStart(2, '0')}`;
    const entries = byDate.get(date) ?? [];
    const planned = entries.filter(game => game.status === 'planned').length;
    const button = node('button', 'calendar-day');
    button.type = 'button';
    button.dataset.day = date;
    button.tabIndex = date === selectedDay ? 0 : -1;
    button.setAttribute('aria-pressed', String(date === selectedDay));
    const counts = entries.length ? `, ${planned} planned, ${entries.length - planned} watched` : '';
    button.setAttribute('aria-label', `${dayFormat.format(utcDate(date))}${counts}`);
    if (date === today) button.setAttribute('aria-current', 'date');
    button.append(node('span', 'day-number', String(day)));
    for (const game of entries.slice(0, 2)) {
      const event = node('span', game.status === 'planned' ? 'calendar-event planned' : 'calendar-event');
      event.title = `${game.status === 'planned' ? 'Planned' : 'Watched'} · ${matchup(game)}`;
      event.append(node('span', null, matchup(game)));
      button.append(event);
    }
    if (entries.length > 2) button.append(node('span', 'extra-events', `+${entries.length - 2}`));
    buttons.push(button);
  }
  calendarGrid.replaceChildren(...buttons);
  if (focusDay) focusCalendarDay();
  $('#agenda-title').textContent = dayFormat.format(utcDate(selectedDay));
  const selected = byDate.get(selectedDay) ?? [];
  const dayGames = $('#day-games');
  dayGames.replaceChildren(...selected.map(game => gameRow(game, true)));
  dayGames.hidden = selected.length === 0;
  $('#day-empty').hidden = selected.length > 0;
  $('#day-empty-copy').textContent = ready ? 'No games on this day.'
    : failed ? 'Could not load your calendar. Reload to try again.' : 'Loading your games…';
}

function focusCalendarDay() {
  calendarGrid.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
}

function selectDay(date, focus = false) {
  selectedDay = date;
  renderCalendar();
  if (focus) focusCalendarDay();
}

function changeMonth(amount) {
  const date = utcDate(`${selectedDay.slice(0, 7)}-01`);
  date.setUTCMonth(date.getUTCMonth() + amount);
  const next = date.toISOString().slice(0, 10);
  if (validDate(next)) selectDay(next);
}

function routeView() {
  const showCalendar = location.hash === '#calendar';
  const showCatalog = location.hash === '#teams';
  calendar.hidden = !showCalendar;
  $('#catalog-view').hidden = !showCatalog;
  $('#log-view').hidden = showCalendar || showCatalog;
  document.querySelector('.top-nav [aria-current]')?.removeAttribute('aria-current');
  $(showCalendar ? '#calendar-link' : showCatalog ? '#catalog-link' : '#log-link').setAttribute('aria-current', 'page');
  if (showCalendar) renderCalendar();
  if (showCatalog) { renderCatalog(); void refreshCatalog(); }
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

function showNotice(message, selector = '#form-notice') {
  const notice = $(selector);
  notice.textContent = message;
  notice.hidden = !message;
}

function openEditor(game, plan = false) {
  if (writing) return;
  if (!ready) { toast('Connect to your account before logging a game.'); void refresh(); return; }
  form.reset();
  editingGame = game ?? null;
  editorStatus = game?.status ?? (plan ? 'planned' : 'watched');
  const planned = editorStatus === 'planned';
  $('#editor-title').textContent = planned ? (game ? 'Edit planned game' : 'Plan a game') : (game ? 'Edit watched game' : 'Log a game');
  $('#editor-copy').textContent = planned ? 'Enter the date the game is scheduled to be played.' : 'Use the date the game was played to tell rematches apart.';
  form.querySelector('[type="submit"]').textContent = planned ? 'Save planned game' : 'Save watched game';
  fields.sport.value = game?.sport ?? (activeSport === 'Soccer' ? 'Soccer' : 'Hockey');
  if (game) {
    for (const key of ['league', 'team1', 'team2', 'date', 'notes']) fields[key].value = game[key];
  } else if (planned) {
    fields.date.value = selectedDay;
  }
  const replay = editorStatus === 'replay';
  $('#editor-watched-on').hidden = !replay;
  fields.watchedOn.disabled = !replay;
  fields.watchedOn.required = replay;
  fields.watchedOn.value = game?.watchedOn ?? '';
  fields.watchedOn.min = fields.date.value || '1800-01-01';
  $('#editor-planned-on').hidden = !planned;
  fields.plannedOn.disabled = !planned;
  fields.plannedOn.value = game?.plannedOn ?? '';
  fields.plannedOn.min = fields.watchedOn.min;
  updateLeagueOptions();
  resetGamePicker(game);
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

function openSeen(game) {
  if (writing) return;
  seeingGame = game;
  seenForm.reset();
  $('#seen-matchup').textContent = matchup(game);
  $('#seen-live-date').textContent = displayDate(game.date);
  seenForm.elements.watchedOn.min = game.date;
  seenForm.elements.watchedOn.value = todayDate() >= game.date ? todayDate() : game.date;
  updateSeenMode();
  seenDialog.showModal();
}

function updateSeenMode() {
  const replay = seenForm.elements.mode.value === 'replay';
  $('#seen-date-row').hidden = !replay;
  seenForm.elements.watchedOn.disabled = !replay;
  showNotice('', '#seen-notice');
}

for (const button of document.querySelectorAll('[data-add]')) button.addEventListener('click', () => openEditor());
$('#plan-game').addEventListener('click', () => openEditor(null, true));
$('#calendar-prev').addEventListener('click', () => changeMonth(-1));
$('#calendar-next').addEventListener('click', () => changeMonth(1));
$('#calendar-today').addEventListener('click', () => selectDay(todayDate()));
calendarGrid.addEventListener('click', event => {
  const day = event.target.closest('[data-day]');
  if (day) selectDay(day.dataset.day, true);
});
calendarGrid.addEventListener('keydown', event => {
  const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
  if (!Object.hasOwn(offsets, event.key)) return;
  event.preventDefault();
  const date = utcDate(selectedDay);
  date.setUTCDate(date.getUTCDate() + offsets[event.key]);
  const next = date.toISOString().slice(0, 10);
  if (validDate(next)) selectDay(next, true);
});
for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => { if (!writing) document.getElementById(button.dataset.close).close(); });
}
editor.addEventListener('cancel', event => { if (writing) event.preventDefault(); });
seenDialog.addEventListener('cancel', event => { if (writing) event.preventDefault(); });
seenForm.addEventListener('input', updateSeenMode);
for (const button of filters) button.addEventListener('click', () => { activeSport = button.dataset.sport; render(); });
search.addEventListener('input', render);
$('#empty-action').addEventListener('click', () => {
  if (!ready) { void refresh(); return; }
  if (!games.some(game => game.status !== 'planned')) { openEditor(); return; }
  resetFilters();
  render();
  search.focus();
});
form.addEventListener('input', () => showNotice(''));
fields.sport.addEventListener('change', updateLeagueOptions);
fields.date.addEventListener('change', () => {
  fields.watchedOn.min = fields.date.value || '1800-01-01';
  fields.plannedOn.min = fields.watchedOn.min;
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (writing) return;
  let game;
  try {
    game = readGame({ ...Object.fromEntries(new FormData(form)), ...gamePickerValues(), id: editingGame?.id ?? crypto.randomUUID(), status: editorStatus });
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
    if (game.status !== 'planned' && !matchesFilter(game)) resetFilters();
    if (!calendar.hidden) selectedDay = calendarDate(game);
    displaySyncedGames(next);
    editor.close();
    toast(editingGame ? 'Game updated.' : game.status === 'planned' ? 'Game added to your calendar.' : 'Game logged as watched.');
    if (calendar.hidden) $('[data-add]').focus();
    else focusCalendarDay();
  } catch (error) {
    showNotice(error.status === 400 || error.status === 409 ? error.message : 'Could not save the game. Check your connection and try again.');
    if (error.status === 409) void refresh();
  } finally {
    submit.disabled = false;
  }
});

seenForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (writing) return;
  let game;
  try {
    game = readGame({ ...seeingGame, status: seenForm.elements.mode.value, watchedOn: seenForm.elements.watchedOn.value });
  } catch (error) {
    showNotice(error.message, '#seen-notice');
    return;
  }
  const submit = seenForm.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    const { games: next } = await writeGames(() => requestGames('/api/games', { action: 'edit', game, revision: seeingGame.revision }));
    selectedDay = calendarDate(game);
    displaySyncedGames(next);
    seenDialog.close();
    focusCalendarDay();
    toast(`Marked as watched on ${displayDate(selectedDay)}.`);
  } catch (error) {
    showNotice(error.status === 409 ? error.message : 'Could not mark the game as seen. Try again.', '#seen-notice');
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
    if (calendar.hidden) search.focus();
    else focusCalendarDay();
  } catch (error) {
    toast(error.status === 409 ? error.message : 'Could not remove the game. Try again.');
    if (error.status === 409) void refresh();
  }
});

$('#export').addEventListener('click', () => {
  backup.open = false;
  try {
    if (!ready) { toast('Load your game log before exporting it.'); return; }
    const contents = JSON.stringify({ version: 2, games: games.map(readGame) }, null, 2);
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
window.addEventListener('hashchange', routeView);
for (let day = 1; day <= 7; day++) {
  // January 1, 2023 was a Sunday.
  $('#calendar-weekdays').append(node('span', null, weekdayFormat.format(new Date(Date.UTC(2023, 0, day)))));
}
routeView();
initCatalog();
render();
void refresh();
