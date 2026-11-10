let catalog = { leagues: [], teams: [], revision: 0 };
let catalogLoaded = false;
let catalogLoading = false;
let catalogSaving = false;
let catalogFailed = false;
let catalogDraft = null;
let preferSavedPicker = true;
let savedPickerActive = false;

const international = '*';
const pickerIds = ['pick-country', 'pick-league', 'pick-country-1', 'pick-country-2', 'pick-team-1', 'pick-team-2'];
const sortLabels = (first, second) => first.localeCompare(second, undefined, { sensitivity: 'base' });

function countryOptions(entries) {
  const options = new Map();
  for (const { country } of entries) if (country) options.set(normalize(country), country);
  return [...options].sort((first, second) => sortLabels(first[1], second[1]));
}

function selectOptions(select, options, placeholder, selectOnlyChoice = false) {
  const previous = select.value;
  select.replaceChildren(new Option(placeholder, ''), ...options.map(([value, label]) => new Option(label, value)));
  if (options.some(([value]) => value === previous)) select.value = previous;
  else if (selectOnlyChoice && options.length === 1) select.value = options[0][0];
}

function sortedCatalog(entries) {
  return [...entries].sort((first, second) => sortLabels(first.name, second.name) || sortLabels(first.country, second.country));
}

async function refreshCatalog() {
  if (catalogLoading || catalogSaving) return;
  catalogLoading = true;
  try {
    const next = await requestGames('/api/catalog');
    if (next.revision >= catalog.revision) catalog = next;
    catalogLoaded = true;
    catalogFailed = false;
  } catch {
    catalogFailed = true;
  } finally {
    catalogLoading = false;
    renderCatalog();
    if (editor.open) renderGamePicker();
  }
}

function renderCatalog() {
  const sport = $('#catalog-sport').value;
  const leagues = catalog.leagues.filter(entry => entry.sport === sport);
  const teams = catalog.teams.filter(entry => entry.sport === sport);
  const countries = countryOptions([...leagues, ...teams]);
  if (leagues.some(league => !league.country)) countries.push([international, 'International']);
  const countrySelect = $('#catalog-country');
  selectOptions(countrySelect, countries, 'All countries');
  const selected = countrySelect.value;
  const matchesCountry = entry => !selected || (entry.country ? normalize(entry.country) : international) === selected;
  const shownLeagues = leagues.filter(matchesCountry);
  const shownTeams = teams.filter(matchesCountry);
  $('#saved-leagues').replaceChildren(...sortedCatalog(shownLeagues).map(entry => catalogRow('league', entry)));
  $('#saved-teams').replaceChildren(...sortedCatalog(shownTeams).map(entry => catalogRow('team', entry)));
  $('#leagues-empty').hidden = shownLeagues.length > 0;
  $('#teams-empty').hidden = shownTeams.length > 0;
  const status = $('#catalog-status');
  status.hidden = catalogLoaded && !catalogFailed;
  status.textContent = catalogFailed ? 'Could not load your teams and leagues. Reopen this page to retry.' : 'Loading teams and leagues…';
}

function catalogRow(kind, entry) {
  const row = node('li', 'catalog-item');
  const details = node('div');
  const leagueNames = kind === 'team' ? catalog.leagues.filter(league => entry.leagueIds.includes(league.id)).map(league => league.name) : [];
  const subtitle = [entry.country || 'International', ...leagueNames].join(' · ');
  details.append(node('h3', null, entry.name), node('p', null, subtitle));
  const edit = node('button', 'icon-button');
  edit.type = 'button';
  edit.setAttribute('aria-label', `Edit ${entry.name} (${entry.country || 'International'})`);
  edit.append(icon('edit'));
  edit.addEventListener('click', () => openCatalogEditor(kind, entry));
  row.append(details, edit);
  return row;
}

function openCatalogEditor(kind, entry = null) {
  if (catalogSaving) return;
  if (!catalogLoaded) { toast('Connect to your account before editing teams and leagues.'); void refreshCatalog(); return; }
  const catalogForm = $('#catalog-form');
  const values = catalogForm.elements;
  catalogForm.reset();
  catalogDraft = { kind, entry, revision: catalog.revision };
  values.sport.value = entry?.sport ?? $('#catalog-sport').value;
  values.sport.disabled = Boolean(entry);
  values.name.value = entry?.name ?? '';
  values.name.maxLength = kind === 'league' ? 60 : 80;
  values.country.value = entry?.country ?? ($('#catalog-country').value && $('#catalog-country').value !== international
    ? $('#catalog-country').selectedOptions[0].textContent : '');
  values.international.checked = Boolean(entry && !entry.country);
  $('#catalog-editor-title').textContent = `${entry ? 'Edit' : 'Add'} ${kind}`;
  $('#catalog-name-label').textContent = kind === 'team' ? 'Team name' : 'League name';
  $('#catalog-country-label').textContent = kind === 'team' ? 'Team country' : 'Country or region';
  $('#catalog-international').hidden = kind === 'team';
  $('#remove-catalog').hidden = !entry;
  $('#known-countries').replaceChildren(...countryOptions([...catalog.leagues, ...catalog.teams]).map(([, label]) => new Option(label, label)));
  showNotice('', '#catalog-notice');
  updateCatalogEditor(entry?.leagueIds ?? []);
  $('#catalog-editor').showModal();
}

function updateCatalogEditor(memberships = []) {
  const values = $('#catalog-form').elements;
  const team = catalogDraft.kind === 'team';
  const crossBorder = !team && values.international.checked;
  $('#catalog-editor-country').hidden = crossBorder;
  values.country.disabled = crossBorder;
  const domestic = team ? catalog.leagues.filter(league => league.country && league.sport === values.sport.value) : [];
  $('#catalog-memberships').hidden = domestic.length === 0;
  $('#catalog-membership-options').replaceChildren(...sortedCatalog(domestic).map(league => {
    const label = node('label', 'checkbox-label');
    const check = node('input');
    check.type = 'checkbox';
    check.name = 'membership';
    check.value = league.id;
    check.checked = memberships.includes(league.id);
    label.append(check, document.createTextNode(`${league.name} · ${league.country}`));
    return label;
  }));
  const hasMembers = catalogDraft.entry && catalog.teams.some(entry => entry.leagueIds.includes(catalogDraft.entry.id));
  $('#catalog-editor-copy').textContent = team
    ? 'Set the team’s own country. It can play in any international competition.'
    : crossBorder ? (hasMembers ? 'Changing this competition to international removes its domestic team memberships.' : 'Both teams can come from any country.')
      : 'Use a region such as Canada / United States for a cross-border league.';
}

async function changeCatalog(remove = false) {
  if (catalogSaving) return;
  const { kind, entry, revision } = catalogDraft;
  if (revision !== catalog.revision) { showNotice('The catalog changed. Reopen this entry to edit the latest version.', '#catalog-notice'); return; }
  const catalogForm = $('#catalog-form');
  const values = catalogForm.elements;
  const item = {
    id: entry?.id ?? crypto.randomUUID(), sport: values.sport.value, name: values.name.value.trim(),
    country: values.country.disabled ? '' : values.country.value.trim(),
  };
  let { leagues, teams } = catalog;
  if (kind === 'league') {
    leagues = leagues.filter(league => league.id !== item.id);
    if (!remove) leagues.push(item);
    if (remove || !item.country) teams = teams.map(team => ({ ...team, leagueIds: team.leagueIds.filter(id => id !== item.id) }));
  } else {
    teams = teams.filter(team => team.id !== item.id);
    if (!remove) teams.push({ ...item, leagueIds: new FormData(catalogForm).getAll('membership') });
  }
  catalogSaving = true;
  const submit = catalogForm.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    catalog = await requestGames('/api/catalog', { leagues, teams, revision });
    $('#catalog-sport').value = item.sport;
    $('#catalog-country').value = '';
    renderCatalog();
    $('#catalog-editor').close();
    $(kind === 'team' ? '#add-team' : '#add-league').focus();
    toast(remove ? `${kind === 'team' ? 'Team' : 'League'} removed.` : `${kind === 'team' ? 'Team' : 'League'} saved.`);
  } catch (error) {
    showNotice(error.status ? error.message : 'Could not save your catalog. Try again.', '#catalog-notice');
    if (error.status === 409) { catalogSaving = false; void refreshCatalog(); }
  } finally {
    catalogSaving = false;
    submit.disabled = false;
  }
}

function resetGamePicker(game) {
  preferSavedPicker = !game;
  for (const id of pickerIds) document.getElementById(id).value = '';
  renderGamePicker();
}

function renderGamePicker() {
  const sport = fields.sport.value;
  const leagues = catalog.leagues.filter(league => league.sport === sport);
  const teams = catalog.teams.filter(team => team.sport === sport);
  savedPickerActive = preferSavedPicker && leagues.length > 0;
  $('#saved-picker').hidden = !savedPickerActive;
  const toggle = $('#picker-mode');
  toggle.hidden = !leagues.length;
  toggle.textContent = savedPickerActive ? 'Enter manually' : 'Use saved teams';
  const hint = $('#picker-hint');
  hint.textContent = leagues.length ? 'Choose from your saved leagues and teams.' : 'Save leagues and teams in Teams & Leagues to select them here.';
  for (const label of form.querySelectorAll('[data-manual]')) {
    label.hidden = savedPickerActive;
    label.querySelector('input').disabled = savedPickerActive;
  }
  for (const id of pickerIds) document.getElementById(id).disabled = !savedPickerActive;
  if (!savedPickerActive) return;

  const countries = countryOptions(leagues);
  if (leagues.some(league => !league.country)) countries.push([international, 'International']);
  const country = $('#pick-country');
  selectOptions(country, countries, 'Choose a country or region', true);
  const world = country.value === international;
  const availableLeagues = country.value ? leagues.filter(league => world ? !league.country : normalize(league.country) === country.value) : [];
  const leagueSelect = $('#pick-league');
  selectOptions(leagueSelect, sortedCatalog(availableLeagues).map(league => [league.id, league.name]), 'Choose a league', true);
  const league = availableLeagues.find(entry => entry.id === leagueSelect.value);
  const roster = league ? teams.filter(team => world || team.leagueIds.includes(league.id)) : [];
  for (const label of form.querySelectorAll('[data-international]')) label.hidden = !world;
  for (const slot of [1, 2]) {
    const teamCountry = $(`#pick-country-${slot}`);
    teamCountry.disabled = !world;
    selectOptions(teamCountry, world ? countryOptions(roster) : [], 'Any country');
    const eligible = world && teamCountry.value ? roster.filter(team => normalize(team.country) === teamCountry.value) : roster;
    const options = sortedCatalog(eligible).map(team => [team.id, `${team.name} · ${team.country}`]);
    selectOptions($(`#pick-team-${slot}`), options, `Choose team ${slot}`);
  }
  if (league && roster.length < 2) hint.textContent = 'Add teams in Teams & Leagues, or enter this game manually.';
}

function gamePickerValues() {
  if (!savedPickerActive) return {};
  const league = catalog.leagues.find(entry => entry.id === $('#pick-league').value);
  const first = catalog.teams.find(entry => entry.id === $('#pick-team-1').value);
  const second = catalog.teams.find(entry => entry.id === $('#pick-team-2').value);
  if (!league || !first || !second) throw new Error('Choose a league and two teams.');
  return { league: league.name, team1: first.name, team2: second.name };
}

function initCatalog() {
  $('#catalog-sport').addEventListener('change', renderCatalog);
  $('#catalog-country').addEventListener('change', renderCatalog);
  $('#add-league').addEventListener('click', () => openCatalogEditor('league'));
  $('#add-team').addEventListener('click', () => openCatalogEditor('team'));
  const catalogForm = $('#catalog-form');
  catalogForm.elements.sport.addEventListener('change', () => updateCatalogEditor());
  catalogForm.elements.international.addEventListener('change', () => updateCatalogEditor());
  catalogForm.addEventListener('input', () => showNotice('', '#catalog-notice'));
  catalogForm.addEventListener('submit', event => { event.preventDefault(); void changeCatalog(); });
  const catalogDialog = $('#catalog-editor');
  for (const button of catalogDialog.querySelectorAll('[data-catalog-close]')) {
    button.addEventListener('click', () => { if (!catalogSaving) catalogDialog.close(); });
  }
  catalogDialog.addEventListener('cancel', event => { if (catalogSaving) event.preventDefault(); });
  $('#remove-catalog').addEventListener('click', () => {
    if (!catalogSaving && confirm(`Remove ${catalogDraft.entry.name} from your saved ${catalogDraft.kind === 'team' ? 'teams' : 'leagues'}?`)) void changeCatalog(true);
  });
  $('#picker-mode').addEventListener('click', () => { preferSavedPicker = !savedPickerActive; renderGamePicker(); });
  fields.sport.addEventListener('change', renderGamePicker);
  for (const id of pickerIds.slice(0, 4)) document.getElementById(id).addEventListener('change', renderGamePicker);
  window.addEventListener('focus', refreshCatalog);
  window.addEventListener('online', refreshCatalog);
  void refreshCatalog();
}
