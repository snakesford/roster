import {changePlayer, newPlayer, joinMatch, bootPlayer, closeMatch, leaveMatch, profileRoster, validateName, createMatchCode, requestSwap, acceptSwap, cancelSwap} from './match-model.mjs?v=consensual-swaps-1';
const $ = id => document.getElementById(id);
const message = text => { $('match-status').textContent = text; if (current) $('status').textContent = text; };
let sdk, db, uid, matchId, current, connected = false, busy = false, unsubscribe;
let matchLoading = false;
const hasActiveMatch = () => matchLoading || (!!current?.players?.[uid] && !current.closed);
let requestedId = new URL(location.href).searchParams.get('match');
const validId = id => /^[A-Za-z0-9_-]{20,64}$/.test(id || '');
function enteredMatchId() {
  const input = ($('match-invite').value || '').trim();
  if (validId(input)) return input;
  try {
    const link = new URL(input);
    if (!['https:', 'http:'].includes(link.protocol)) return null;
    const id = link.searchParams.get('match');
    return validId(id) ? id : null;
  } catch { return null; }
}
$('match-invite').value = validId(requestedId) ? location.href : '';
$('match-invite').oninput = controls;
function controls() {
  $('match-setup').hidden = !!current?.players?.[uid] && !current.closed;
  $('match-create').disabled = !uid || !connected || busy || hasActiveMatch();
  $('lobby-name').disabled = busy || hasActiveMatch();
  $('match-join').disabled = !uid || !connected || busy || !validId(enteredMatchId());
}
async function action(work) {
  if (busy) return;
  if (!connected) { message('You are offline. Reconnect before changing your match.'); return; }
  busy = true; controls(); renderMatch();
  try { await work(); message(''); return true; }
  catch (error) { message(error.message || 'Unable to save this change.'); }
  finally { busy = false; controls(); renderMatch(); }
}
function playerName() {
  return validateName($('match-name').value);
}
function watch(id) {
  unsubscribe?.(); matchLoading = true; current = null; matchId = id; requestedId = id; renderMatch();
  const link = new URL(location.href); link.searchParams.set('match', id); link.hash = 'match';
  history.replaceState(null, '', link); showPage();
  $('match-link').value = link.href;
  $('match-share-code').value = id;
  $('match-invite').value = link.href;
  $('match-share').hidden = false;
  let profileLoaded = false;
  unsubscribe = sdk.onValue(sdk.ref(db, `matches/${id}`), snapshot => {
    const wasJoined = !!current?.players?.[uid];
    matchLoading = false; current = snapshot.val(); renderMatch();
    if (!profileLoaded && current?.players?.[uid] && !current.closed && connected && !busy) {
      profileLoaded = true;
      const roster = profileRoster(window.getAccountProfile?.() || {});
      if (JSON.stringify(current.players[uid].roster || {}) !== JSON.stringify(roster)) updatePlayer(uid, {roster});
    }
    if (wasJoined && current && !current.players?.[uid]) message('The host removed you from the lobby. You can rejoin using the invite link.');
    if (!current) message('This match does not exist.');
  }, error => { matchLoading = false; current = null; renderMatch(); message(`Unable to load match: ${error.message}`); });
}
async function updateMatch(transform) {
  return action(async () => {
    // Transactions retry against the newest complete match, including hero claims.
    let conflict;
    const result = await sdk.runTransaction(sdk.ref(db, `matches/${matchId}`), value => {
      if (!value) return value; // Firebase may initially supply an empty local cache.
      try { conflict = undefined; return transform(value); }
      catch (error) { conflict = error; return undefined; }
    }, {applyLocally: false});
    if (conflict) throw conflict;
    if (!result.committed || !result.snapshot.exists()) throw new Error('Match changed. Please try again.');
  });
}
function updatePlayer(target, patch) {
  return updateMatch(value => changePlayer(value, uid, target, patch));
}
function renderMatchCounts() {
  const container = $('match-counts'); container.replaceChildren();
  container.hidden = !current || !!current.closed;
  if (container.hidden) return;
  const players = Object.values(current.players || {});
  for (const [tier, label, color] of [
    ['all', 'Total players', '#edf0e6'], ['high', 'High', '#f8e8a0'],
    ['mid', 'Mid', '#dcd9f7'], ['newer', 'Newer', '#cde6fa'], ['unsorted', 'Unsorted', '#f1f3eb']
  ]) {
    const count = tier === 'all' ? players.length : players.filter(player => (player.tier || 'unsorted') === tier).length;
    const card = document.createElement('section'); card.className = 'stat-card';
    card.style.setProperty('--tier-color', color);
    const title = document.createElement('h2'); title.textContent = label;
    const number = document.createElement('strong'); number.textContent = count;
    card.append(title, number); container.append(card);
  }
}
function renderMatchTeams() {
  const container = $('match-teams');
  container.replaceChildren();
  container.hidden = !current || !!current.closed;
  $('match-teams-section').hidden = container.hidden;
  if (container.hidden) return;
  for (const [team, name] of [['sapphire', 'Archmother'], ['amber', 'Hidden King']]) {
    const panel = document.createElement('section'); panel.className = `match-team match-team-${team}`;
    const players = Object.entries(current.players || {}).map(([id,player])=>({...player,id})).filter(player => player.team === team)
      .sort((a, b) => Number(a.slot) - Number(b.slot));
    const heading = document.createElement('h2'); heading.textContent = `${name} · ${players.length}`;
    panel.append(heading);
    const list = document.createElement('ul'); list.className = 'match-team-players';
    for (let slot = 0; slot < Math.max(6, players.length); slot++) {
      const player = players[slot];
      const row = document.createElement('li'); row.className = 'match-team-player';
      const actions=document.createElement('div');actions.className='team-slot-actions';row.append(actions);
      if (!player) {
        row.classList.add('match-team-empty');
        row.setAttribute('aria-label', `${name} empty player slot ${slot + 1}`);
        const placeholder = document.createElement('div'); placeholder.className = 'match-team-hero';
        const spacer = document.createElement('strong'); spacer.setAttribute('aria-hidden', 'true');
        row.append(spacer, placeholder); list.append(row); continue;
      }
      if (player.id !== uid && current.players?.[uid] && ['sapphire','amber'].includes(current.players[uid].team)) {
        const incoming=current.swap?.from===player.id && current.swap?.to===uid;
        const swapButton=document.createElement('button');swapButton.type='button';swapButton.className='team-swap-button';
        swapButton.textContent=incoming?'✉':'⇄';
        swapButton.setAttribute('aria-label',incoming?`Accept swap with ${player.name}`:`Request swap with ${player.name}`);
        swapButton.title=incoming?`Accept swap with ${player.name}`:`Request swap with ${player.name}`;
        swapButton.disabled=!connected || busy || (!!current.swap && !incoming);
        swapButton.onclick=()=>updateMatch(value=>incoming?acceptSwap(value,uid):requestSwap(value,uid,player.id));
        actions.append(swapButton);
      }
      const top = Object.values(player.roster || {}).sort((a, b) => (b.priority || 0) - (a.priority || 0))[0];
      const hero = heroCatalog.find(hero => hero.name === top?.hero);
      const card = document.createElement('div'); card.className = 'match-team-hero';
      if (top?.priority > 0) card.classList.add('has-priority');
      if (hero) {
        const portrait = document.createElement('img'); portrait.src = hero.image;
        portrait.alt = hero.name; portrait.loading = 'lazy'; card.append(portrait);
        const priority = document.createElement('span'); priority.className = 'match-team-priority';
        priority.textContent = Array(top.priority || 0).fill('▲').join('\n');
        priority.setAttribute('aria-label', `Priority ${top.priority || 0}`);
        card.append(priority);
      }
      const label = document.createElement('strong'); label.textContent = player.name;
      row.append(label, card); list.append(row);
    }
    panel.append(list); container.append(panel);
  }
}
function renderDraftFeedback() {
  const quick=$('quick-feedback'); quick.replaceChildren();
  const timing=$('team-timing'); timing.replaceChildren();
  $('team-timing-section').hidden=!current || !!current.closed;
  $('quick-feedback-section').hidden=!current || !!current.closed;
  if(!current || current.closed)return;
  const players=Object.values(current.players || {});
  for(const [team,label] of [['sapphire','Archmother'],['amber','Hidden King']]){
    const summary=document.createElement('section');summary.className=`draft-feedback-card draft-feedback-${team}`;
    const title=document.createElement('h3');title.textContent=label;summary.append(title);
    const roles=document.createElement('div');roles.className='quick-feedback-roles';
    for(const note of quickDraftFeedback(players,team)){
      const row=document.createElement('p');row.className=`quick-feedback-note ${note.covered ? 'role-covered' : note.warning ? 'role-missing' : 'role-unknown'}`;
      const status=document.createElement('strong');status.className=note.warning?'draft-role-warning':'draft-role-neutral';status.textContent=`${note.covered ? '✓ ' : note.warning ? '✕ ' : ''}${note.label}${note.covered ? ' · Covered' : note.warning ? ' · Missing' : ''}`;
      const suggestion=document.createElement('span');suggestion.textContent=note.suggestion;
      row.append(status,suggestion);roles.append(row);
    }
    summary.append(roles);quick.append(summary);
    const outlook=teamTimingFeedback(players,team);
    const timingCard=document.createElement('section');timingCard.className=`draft-feedback-card draft-feedback-${team}`;
    const timingTitle=document.createElement('h3');timingTitle.textContent=label;
    const badge=document.createElement('strong');badge.className=`team-timing-badge timing-${outlook.kind}`;badge.textContent=outlook.label;
    const detail=document.createElement('p');detail.className='match-help';detail.textContent=outlook.detail;
    const plan=document.createElement('p');plan.className='timing-plan';plan.textContent=outlook.plan;
    timingCard.append(timingTitle,badge,detail,plan);
    if(outlook.provisional){const note=document.createElement('p');note.className='match-help';note.textContent='Provisional — finish the lineup and set clear top priorities.';timingCard.append(note);}
    timing.append(timingCard);
  }
}
function renderSwapRequest() {
  const container=$('match-swap-request');container.replaceChildren();
  const swap=current?.swap;
  container.hidden=!swap || !!current?.closed;
  if(container.hidden)return;
  const from=current.players?.[swap.from]?.name || 'A player';
  const to=current.players?.[swap.to]?.name || 'a player';
  const text=document.createElement('span');
  text.textContent=uid===swap.to?`${from} wants to swap team positions with you.`:`${from} requested a swap with ${to}. Waiting for confirmation.`;
  container.append(text);
  if(uid===swap.to){
    const accept=document.createElement('button');accept.type='button';accept.className='team-swap-button';accept.textContent='✉ Accept swap';
    accept.setAttribute('aria-label',`Accept swap with ${from}`);accept.disabled=!connected || busy;
    accept.onclick=()=>updateMatch(value=>acceptSwap(value,uid));container.append(accept);
  }
  if([swap.from,swap.to,current.owner].includes(uid)){
    const cancel=document.createElement('button');cancel.type='button';cancel.textContent=uid===swap.to?'Decline':'Cancel request';cancel.disabled=!connected || busy;
    cancel.onclick=()=>updateMatch(value=>cancelSwap(value,uid));container.append(cancel);
  }
}
function renderMatch() {
  controls();
  $('match-lobby').hidden = !current || !!current.closed;
  $('match-close').hidden = !current || current.owner !== uid || !!current.closed;
  $('match-close').disabled = !connected || busy;
  $('match-leave').hidden = !current?.players?.[uid] || !!current?.closed;
  $('match-leave').disabled = !connected || busy;
  $('match-share').hidden = !current || !!current.closed;
  window.dispatchEvent(new CustomEvent('roster:sync', {detail: current && !current.closed ? {
    players: Object.entries(current.players || {}).map(([id, player]) => ({id, name: player.name, tier: player.tier || 'unsorted'})),
    connected,
    joined: !!current.players?.[uid],
    canEdit: id => connected && !busy && !!current?.players?.[uid] && (id === uid || current.owner === uid),
    update: updatePlayer
  } : null}));
  renderMatchCounts();
  renderMatchTeams();
  renderSwapRequest();
  renderDraftFeedback();
  $('match-title').textContent = current?.name || 'MATCH LOBBY';
  const list = $('match-players'); list.replaceChildren();
  if (current?.closed) {
    message('Match closed. Create a new match to play again.');
    return;
  }
  const teamLists = {};
  for (const [team, label] of [['sapphire', 'Archmother'], ['amber', 'Hidden King'], ['unassigned', 'Choose a team']]) {
    const section = document.createElement('section'); section.className = `lobby-team lobby-team-${team}`;
    const title = document.createElement('h3'); title.className = 'lobby-team-title'; title.textContent = label;
    const cards = document.createElement('div'); cards.className = 'lobby-team-cards';
    section.append(title, cards); list.append(section); teamLists[team] = cards;
    if (team === 'unassigned') section.hidden = !Object.values(current?.players || {}).some(player => !['sapphire', 'amber'].includes(player.team));
  }
  for (const [id, player] of Object.entries(current?.players || {})) {
    const card = document.createElement('section'); card.className = 'player-stat-card';
    const header = document.createElement('div'); header.className = 'match-player-header';
    const heading = document.createElement('h3'); heading.textContent = player.name + (id === uid ? ' (you)' : ''); header.append(heading);
    const ranks = [['unsorted', 'Unsorted'], ['high', 'High'], ['mid', 'Mid'], ['newer', 'Newer']];
    const tier = ranks.some(([value]) => value === player.tier) ? player.tier : 'unsorted';
    const rank = document.createElement(current.owner === uid ? 'select' : 'span');
    rank.className = `match-player-rank rank-${tier}`;
    rank.setAttribute('aria-label', `Rank for ${player.name}`);
    if (current.owner === uid) {
      for (const [value, label] of ranks) rank.add(new Option(label, value));
      rank.value = tier; rank.disabled = !connected || busy;
      rank.onchange = () => updatePlayer(id, {tier: rank.value});
    } else {
      rank.textContent = ranks.find(([value]) => value === tier)[1];
    }
    if (current.owner === uid && id !== uid) {
      const boot = document.createElement('button'); boot.type = 'button';
      boot.className = 'boot-player'; boot.textContent = 'Boot';
      boot.setAttribute('aria-label', `Boot ${player.name} from lobby`);
      boot.disabled = !connected || busy;
      boot.onclick = () => updateMatch(value => bootPlayer(value, uid, id));
      header.append(boot);
    }
    header.append(rank); card.append(header);
    const editable = connected && !busy && (id === uid || current.owner === uid);
    const fields = document.createElement('div'); fields.className = 'player-stat-fields';
    const winsSection = document.createElement('div'); winsSection.className = 'wins-section';
    const winsLabel = document.createElement('span'); winsLabel.textContent = 'Wins';
    const counter = document.createElement('div'); counter.className = 'wins-counter';
    const wins = Number.isSafeInteger(player.wins) ? player.wins : 0;
    const number = document.createElement('output'); number.textContent = wins;
    number.setAttribute('aria-label', `Wins for ${player.name}`);
    const up = document.createElement('button'); up.textContent = '↑'; up.setAttribute('aria-label', `Add a win for ${player.name}`);
    const down = document.createElement('button'); down.textContent = '↓'; down.setAttribute('aria-label', `Remove a win for ${player.name}`);
    const canEditWins = connected && !busy && current.owner === uid;
    up.disabled = !canEditWins || wins === Number.MAX_SAFE_INTEGER; down.disabled = !canEditWins || wins === 0;
    const adjustWins = amount => updateMatch(value => changePlayer(value, uid, id, {wins: Math.max(0, (value.players[id]?.wins || 0) + amount)}));
    up.onclick = () => adjustWins(1); down.onclick = () => adjustWins(-1);
    counter.append(up, number, down); winsSection.append(winsLabel, counter);
    const rosterSection = document.createElement('div'); rosterSection.className = 'character-stat';
    const rosterLabel = document.createElement('span'); rosterLabel.textContent = 'Roster';
    const heroes = document.createElement('ul'); heroes.className = 'favorite-heroes';
    for (const entry of Object.values(player.roster || {}).sort((a, b) => (b.priority || 0) - (a.priority || 0))) {
      const hero = heroCatalog.find(hero => hero.name === entry.hero);
      const item = document.createElement('li'); item.className = 'stats-hero'; item.title = entry.hero;
      const portrait = document.createElement('div'); portrait.className = 'stats-hero-portrait';
      if (entry.priority > 0) portrait.classList.add('has-priority');
      if (hero) {
        const image = document.createElement('img'); image.src = hero.image; image.alt = hero.name; image.loading = 'lazy'; portrait.append(image);
      } else { const label = document.createElement('span'); label.textContent = entry.hero; portrait.append(label); }
      const marker = document.createElement('span'); marker.className = 'stats-hero-priority'; marker.textContent = Array(entry.priority || 0).fill('▲').join('\n');
      marker.setAttribute('aria-label', `Priority ${entry.priority || 0}`); portrait.append(marker);
      item.append(portrait); heroes.append(item);
    }
    if (!heroes.children.length) { const empty = document.createElement('li'); empty.className = 'heroes-empty'; empty.textContent = 'No ritualists selected'; heroes.append(empty); }
    const selectHeroes = document.createElement('button'); selectHeroes.type = 'button';
    selectHeroes.className = 'select-roster-heroes'; selectHeroes.textContent = 'Select ritualists';
    selectHeroes.setAttribute('aria-label', `Select ritualists for ${player.name}`);
    selectHeroes.disabled = !editable;
    selectHeroes.onclick = () => {
      const editingMatchId = matchId;
      const entries = Object.values(player.roster || {});
      editHeroes({
        favoriteHeroes: entries.map(entry => entry.hero),
        favoriteHeroPriorities: Object.fromEntries(entries.map(entry => [entry.hero, entry.priority || 0]))
      }, async (favoriteHeroes, favoriteHeroPriorities) => {
        if (matchId !== editingMatchId) return;
        const saved = await updatePlayer(id, {roster: profileRoster({favoriteHeroes, favoriteHeroPriorities})});
        if (saved && id === uid) {
          account.favoriteHeroes = favoriteHeroes;
          account.favoriteHeroPriorities = favoriteHeroPriorities;
          saveAccount('Ritualists saved.'); renderAccount();
        }
      });
    };
    rosterSection.append(rosterLabel, heroes, selectHeroes); fields.append(winsSection, rosterSection); card.append(fields);
    const teamChoices = document.createElement('div'); teamChoices.className = 'team-choices';
    teamChoices.setAttribute('role', 'group');
    teamChoices.setAttribute('aria-label', `Team for ${player.name}`);
    for (const [team, label] of [['sapphire', 'Archmother'], ['amber', 'Hidden King']]) {
      const button = document.createElement('button'); button.type = 'button';
      button.className = `team-choice team-choice-${team}`; button.textContent = label;
      button.setAttribute('aria-pressed', String(player.team === team));
      const full = Object.values(current.players || {}).filter(member => member.team === team).length >= 6;
      button.disabled = !editable || (full && player.team !== team);
      if (full && player.team !== team) { button.textContent = `${label} (Full)`; button.title = 'This team already has 6 players.'; }
      button.onclick = () => updatePlayer(id, {team});
      teamChoices.append(button);
    }
    card.append(teamChoices);

    (teamLists[player.team] || teamLists.unassigned).append(card);
  }
}
window.addEventListener('account:heroes-changed', async event => {
  if (!current?.players?.[uid] || current.closed) return;
  const saved = await updatePlayer(uid, {roster: profileRoster(event.detail)});
  if (!saved) $('account-status').textContent = 'Ritualists saved on this device. Reconnect and save again to update the match.';
});
window.addEventListener('account:name-changed', async event => {
  if (!current?.players?.[uid] || current.closed) return;
  const saved = await updatePlayer(uid, {name: event.detail.name});
  if (!saved) $('account-status').textContent = 'Name saved on this device. The lobby name could not be updated; reconnect and save again.';
});
$('match-leave').onclick = async () => {
  const left = await updateMatch(value => leaveMatch(value, uid));
  if (!left) return;
  unsubscribe?.(); unsubscribe = undefined;
  current = null; matchId = null; requestedId = null;
  const link = new URL(location.href); link.searchParams.delete('match');
  history.replaceState(null, '', link);
  renderMatch(); message('You left the match. Use its invite link to join again.');
};
$('match-close').onclick = () => updateMatch(value => closeMatch(value, uid));
$('match-create').onclick = () => action(async () => {
  if (hasActiveMatch()) throw new Error('Leave or close your current match before creating another.');
  const name = playerName();
  const lobbyName = validateName($('lobby-name').value, {optional: true});
  const reference = sdk.ref(db, `matches/${createMatchCode()}`);
  const match = {...(lobbyName ? {name: lobbyName} : {}), owner: uid, slots: {'0': uid}, allowDuplicates: false, players: {[uid]: newPlayer(name, '0', window.getAccountProfile?.() || {})}};
  const created = await sdk.runTransaction(reference, value => value === null ? match : undefined, {applyLocally: false});
  if (!created.committed) throw new Error('This code is already in use. Please create the match again.');
  $('lobby-name').value = '';
  watch(reference.key);
});
$('match-join').onclick = () => action(async () => {
  const name = playerName();
  const code = enteredMatchId();
  if (!validId(code)) throw new Error('Paste a valid invite link or match code.');
  let conflict;
  const result = await sdk.runTransaction(sdk.ref(db, `matches/${code}`), value => {
    try { conflict = undefined; return joinMatch(value, uid, name, window.getAccountProfile?.() || {}); }
    catch (error) { conflict = error; return undefined; }
  }, {applyLocally: false});
  if (conflict) throw conflict;
  if (!result.committed || !result.snapshot.exists()) throw new Error('Unable to join match: match does not exist.');
  watch(code);
});
$('match-copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('match-link').value); message('Match link copied.'); }
  catch { $('match-link').select(); message('Select and copy the match link.'); }
};
$('match-copy-code').onclick = async () => {
  try { await navigator.clipboard.writeText($('match-share-code').value); message('Match code copied.'); }
  catch { $('match-share-code').select(); message('Select and copy the match code.'); }
};
async function initialize() {
  controls();
  if (requestedId) { location.hash = 'match'; showPage(); }
  if (!window.FIREBASE_CONFIG) { message('Multiplayer setup required: add your Firebase web configuration to firebase-config.js.'); return; }
  try {
    const base = 'https://www.gstatic.com/firebasejs/12.6.0/';
    const [app, authSDK, database] = await Promise.all([import(base + 'firebase-app.js'), import(base + 'firebase-auth.js'), import(base + 'firebase-database.js')]);
    sdk = database;
    const instance = app.initializeApp(window.FIREBASE_CONFIG);
    const auth = authSDK.getAuth(instance); db = sdk.getDatabase(instance);
    await authSDK.setPersistence(auth, authSDK.browserLocalPersistence);
    await auth.authStateReady();
    const user = auth.currentUser || (await authSDK.signInAnonymously(auth)).user;
    uid = user.uid;
    sdk.onValue(sdk.ref(db, '.info/connected'), snapshot => {
      connected = snapshot.val() === true; controls(); renderMatch();
      message(connected ? 'Connected. Create a match or paste an invite link to join.' : 'Offline — showing last received match. Changes are disabled until reconnection.');
    });
    if (validId(requestedId)) watch(requestedId);
    else if (requestedId) message('Invalid match link. Create a new match.');
  } catch (error) { message(`Multiplayer could not start: ${error.message}`); }
}
initialize();
