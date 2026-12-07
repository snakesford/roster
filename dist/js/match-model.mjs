// Keep names as data: never interpret SQL, markup, or database paths in them.
export function createMatchCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(20)), byte => alphabet[byte % 32]).join('');
}

export function validateName(value, {optional = false} = {}) {
  if (typeof value !== 'string') throw new Error('Name must be text.');
  const name = value.trim();
  if ((!optional && !name) || name.length > 60) throw new Error('Enter a name (1–60 characters).');
  return name;
}

export function changePlayer(match, actor, target, patch) {
  if (!match || !match.players?.[actor]) throw new Error('Join the match first.');
  if (match.closed) throw new Error('This match is closed.');
  if (actor !== target && actor !== match.owner) throw new Error('Only the match administrator can edit another player.');
  if (!match.players[target]) throw new Error('Player not found.');
  const next = structuredClone(match);
  const player = next.players[target];
  for (const field of Object.keys(patch)) {
    if (!['name', 'hero', 'team', 'ready', 'tier', 'roster', 'wins'].includes(field)) throw new Error('Invalid player field.');
  }
  if ('tier' in patch && !['unsorted', 'high', 'mid', 'newer'].includes(patch.tier)) throw new Error('Invalid skill level.');
  if ('wins' in patch && actor !== match.owner) throw new Error('Only the match administrator can change wins.');
  if ('wins' in patch && (!Number.isSafeInteger(patch.wins) || patch.wins < 0)) throw new Error('Invalid win count.');
  if ('team' in patch) {
    if (!['unassigned', 'sapphire', 'amber'].includes(patch.team)) throw new Error('Invalid team.');
    if (patch.team !== 'unassigned' && patch.team !== player.team && Object.values(match.players).filter(member => member.team === patch.team).length >= 6) {
      throw new Error(`${patch.team === 'sapphire' ? 'Archmother' : 'Hidden King'} is full (6 players).`);
    }
  }
  Object.assign(player, patch);
  if ('name' in patch) player.name = validateName(patch.name);
  if ('hero' in patch && patch.hero !== match.players[target].hero) player.ready = false;
  next.claims = {};
  for (const [uid, entry] of Object.entries(next.players)) {
    if (!entry.hero || next.allowDuplicates) continue;
    if (next.claims[entry.hero]) throw new Error('That ritualist was just selected by another player. Choose another ritualist.');
    next.claims[entry.hero] = uid;
  }
  return next;
}
export function profileRoster(profile = {}) {
  return Object.fromEntries([...new Set(profile.favoriteHeroes || [])].slice(0, 3).map((hero, index) => [String(index), {hero, priority: [0, 1, 2].includes(profile.favoriteHeroPriorities?.[hero]) ? profile.favoriteHeroPriorities[hero] : 0}]));
}
export function newPlayer(name, slot = '0', profile = {}) {
  return {slot, name: validateName(name), hero: '', team: 'unassigned', ready: false, tier: 'unsorted', wins: 0, roster: profileRoster(profile)};
}

export function joinMatch(match, uid, name, profile = {}) {
  if (!match) return match;
  if (match.closed) throw new Error('This match is closed.');
  if (match.players?.[uid]) return match;
  const slot = Array.from({length: 12}, (_, i) => String(i)).find(i => !match.slots?.[i]);
  if (slot === undefined) throw new Error('This match is full (12 players).');
  const next = structuredClone(match);
  next.slots[slot] = uid;
  next.players[uid] = newPlayer(name, slot, profile);
  return next;
}

export function bootPlayer(match, actor, target) {
  if (!match || actor !== match.owner) throw new Error('Only the host can boot players.');
  if (match.closed) throw new Error('This match is closed.');
  if (target === match.owner) throw new Error('The host cannot be booted.');
  if (!match.players?.[target]) throw new Error('Player not found.');
  const next = structuredClone(match);
  delete next.slots[next.players[target].slot];
  delete next.players[target];
  if(next.swap && [next.swap.from,next.swap.to].includes(target))delete next.swap;
  for (const [hero, uid] of Object.entries(next.claims || {})) {
    if (uid === target) delete next.claims[hero];
  }
  return next;
}

export function closeMatch(match, actor) {
  if (!match || actor !== match.owner) throw new Error('Only the host can close the match.');
  if (match.closed) throw new Error('This match is already closed.');
  return {...structuredClone(match), closed: true};
}

export function leaveMatch(match, actor) {
  if (!match?.players?.[actor]) throw new Error('Join the match first.');
  if (match.closed) throw new Error('This match is closed.');
  const next = structuredClone(match);
  delete next.slots[next.players[actor].slot];
  delete next.players[actor];
  if(next.swap && [next.swap.from,next.swap.to].includes(actor))delete next.swap;
  for (const [hero, uid] of Object.entries(next.claims || {})) {
    if (uid === actor) delete next.claims[hero];
  }
  if (actor === next.owner) {
    const remaining = Object.keys(next.players).sort((a, b) => Number(next.players[a].slot) - Number(next.players[b].slot));
    if (remaining.length) next.owner = remaining[0];
    else next.closed = true;
  }
  return next;
}

export function requestSwap(match, actor, target) {
  if (!match?.players?.[actor] || !match.players[target]) throw new Error('Both players must be in the lobby.');
  if (match.closed) throw new Error('This match is closed.');
  if (actor === target) throw new Error('Choose another player to swap with.');
  if (match.swap) throw new Error('A swap request is already pending. Accept or cancel it first.');
  const from=match.players[actor], to=match.players[target];
  if (![from.team,to.team].every(team=>['sapphire','amber'].includes(team))) throw new Error('Both players must choose a team first.');
  return {...structuredClone(match),swap:{from:actor,to:target,fromSlot:from.slot,toSlot:to.slot,fromTeam:from.team,toTeam:to.team}};
}
export function acceptSwap(match, actor) {
  if (!match || match.closed) throw new Error('This match is closed.');
  const swap=match.swap;
  if (!swap || swap.to !== actor) throw new Error('Only the requested player can accept this swap.');
  const from=match.players?.[swap.from], to=match.players?.[swap.to];
  if (!from || !to || from.slot!==swap.fromSlot || to.slot!==swap.toSlot || from.team!==swap.fromTeam || to.team!==swap.toTeam) throw new Error('The lineup changed. Cancel this request and send a new one.');
  const next=structuredClone(match);
  next.players[swap.from].team=swap.toTeam; next.players[swap.from].slot=swap.toSlot;
  next.players[swap.to].team=swap.fromTeam; next.players[swap.to].slot=swap.fromSlot;
  next.slots[swap.fromSlot]=swap.to; next.slots[swap.toSlot]=swap.from;
  delete next.swap;
  return next;
}
export function cancelSwap(match, actor) {
  if (!match || match.closed) throw new Error('This match is closed.');
  if (!match.swap || ![match.swap.from,match.swap.to,match.owner].includes(actor)) throw new Error('You cannot cancel this swap.');
  const next=structuredClone(match);delete next.swap;return next;
}
