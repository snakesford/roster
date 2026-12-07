// Kit-based heuristics reviewed 2026-12-07 against https://deadlock.wiki/<name>.
// Tags describe coordination opportunities, not measured win rates or fixed builds.
const ritualistKits = {
  'Apollo': {damage:'Flawless Advance', close:true},
  'Baba': {damage:'Threadsap', frontline:true, close:true},
  'Billy': {engage:'Chain Gang', area:'Bashdown', frontline:true, close:true},
  'Calico': {damage:'Leaping Slash', area:'Gloom Bomb', close:true},
  'Celeste': {damage:'Light Eater'},
  'Deadman Danny': {area:'Strix Salvo'},
  'Drifter': {damage:'Rend', close:true},
  'Graves': {area:'Jar of Dead'},
  'Holliday': {engage:'Spirit Lasso', damage:'Crackshot'},
  'Mina': {damage:'Love Bites'},
  'Mirage': {engage:'Dust Devil', damage:"Djinn’s Mark"},
  'Nurse Harrow': {support:'Wretched Vapors', damage:'Leech Therapy'},
  'Paige': {support:'Plot Armor', engage:'Captivating Read', area:'Bookwyrm'},
  'Rat King': {frontline:true, area:'Scrap Grenade'},
  'Rem': {support:'Lil Helpers'},
  'Silver': {engage:'Entangling Bola', damage:'Slam Fire', close:true},
  'Sinclair': {engage:'Rabbit Hex', damage:'Vexing Bolt'},
  'Solomon': {support:'Kingside Knight', engage:'Rook Battery', damage:'Setup Bishop'},
  'The Doorman': {engage:'Luggage Cart'},
  'Venator': {engage:'Hex-Lined Snap Trap', damage:'Ira Domini'},
  'Victor': {frontline:true, area:'Aura of Suffering', close:true},
  'Violet': {engage:'Still Life', damage:'Living Ink'},
  'Vyper': {engage:'Petrifying Bolas', damage:'Lethal Venom'},
  'Abrams': {engage:'Seismic Impact', frontline:true, close:true},
  'Bebop': {engage:'Grappling Arm', area:'Sticky Bomb', displacement:true},
  'Dynamo': {engage:'Singularity', support:'Rejuvenating Aurora', frontline:true},
  'Grey Talon': {ranged:'Charged Shot', damage:'Charged Shot'},
  'Haze': {damage:'Fixation', close:true},
  'Infernus': {engage:'Concussive Combustion', area:'Afterburn', close:true},
  'Ivy': {engage:'Stone Form', support:'Kudzu Connection'},
  'Kelvin': {support:'Frozen Shelter', frontline:true},
  'Lady Geist': {area:'Essence Bomb', damage:'Malice'},
  'Lash': {engage:'Death Slam', area:'Ground Strike', close:true, displacement:true},
  'McGinnis': {support:'Medicinal Specter', area:'Heavy Barrage', damage:'Mini Turrets'},
  'Mo & Krill': {engage:'Combo', frontline:true, close:true},
  'Paradox': {engage:'Paradoxical Swap', displacement:true},
  'Pocket': {damage:'Barrage', close:true},
  'Seven': {area:'Storm Cloud', damage:'Power Surge'},
  'Shiv': {damage:'Killing Blow', close:true},
  'Vindicta': {ranged:'Assassinate', damage:'Assassinate'},
  'Viscous': {support:'The Cube', engage:'Goo Ball'},
  'Warden': {engage:'Binding Word', frontline:true, close:true},
  'Wraith': {engage:'Telekinesis', damage:'Full Auto'},
  'Yamato': {damage:'Power Slash', close:true}
};
function draftFeedback(players, team) {
  const own=players.filter(player=>player.team===team);
  const picks=[]; const tied=[];
  for(const player of own){
    const roster=Object.values(player.roster || {}).sort((a,b)=>(b.priority || 0)-(a.priority || 0));
    if(!roster[0]?.hero)continue;
    picks.push(roster[0].hero);
    if(roster.length>1 && (roster[0].priority || 0)===(roster[1].priority || 0))tied.push(player.name);
  }
  if(!picks.length)return ['Select ritualists to see ability combinations and coordination tips.'];
  const names=[...new Set(picks)];
  const known=names.filter(name=>ritualistKits[name]);
  const unknown=names.filter(name=>!ritualistKits[name]);
  const notes=[`Analyzing: ${names.join(', ')}.`];
  const has=tag=>known.filter(name=>ritualistKits[name][tag]);
  const engage=has('engage'), damage=known.filter(name=>ritualistKits[name].damage || ritualistKits[name].area);
  const support=has('support'), frontline=has('frontline'), ranged=has('ranged'), close=has('close');
  const pair=(left,right)=>left.flatMap(a=>right.filter(b=>b!==a).map(b=>[a,b]))[0];
  const combo=pair(engage,damage);
  if(combo){
    const [a,b]=combo;
    notes.push(`Setup → damage: ${a} can start with ${ritualistKits[a].engage}; ${b} follows with ${ritualistKits[b].area || ritualistKits[b].damage}. Call the target and wait for the setup to land before committing damage.`);
  }
  const protectedPair=pair(support,[...close,...ranged,...damage]);
  if(protectedPair){
    const [a,b]=protectedPair;
    notes.push(`Support pairing: ${a} brings ${ritualistKits[a].support} to support ${b} during a fight. Coordinate positioning and timing so the support is available when ${b} commits.`);
  }
  const spacePair=pair(frontline,ranged);
  if(spacePair){
    const [a,b]=spacePair;
    notes.push(`Front-to-back: ${a} can contest space while ${b} attacks from range with ${ritualistKits[b].ranged}. Stay within follow-up distance rather than diving out of sight.`);
  }
  if(names.includes('Dynamo') && names.includes('Paradox')) notes.push('Timing risk: Paradoxical Swap can remove a target from Singularity. Use the swap before the pull or after it ends.');
  if(names.includes('McGinnis') && (names.includes('Seven') || ranged.length)) notes.push('Sightline risk: coordinate Spectral Wall placement so it does not block allied ranged attacks or Seven’s Storm Cloud.');
  if(names.includes('Kelvin') && ranged.length) notes.push('Positioning: call Frozen Shelter before casting so ranged teammates can reposition around the dome.');
  if(engage.length>1)notes.push(`Control chain: ${engage.join(', ')} offer setup tools. Stagger them instead of spending every control ability at once.`);
  if(ranged.length>1)notes.push(`${ranged.join(' + ')} provide ranged pressure. Hold separate firing angles and keep protection nearby against dives.`);
  if(close.length>=3)notes.push(`Close-range commitment: ${close.join(', ')} want to enter the fight. Coordinate one entry rather than chasing separate targets.`);
  if(unknown.length)notes.push(`Compatibility coverage is incomplete for ${unknown.join(', ')}; their abilities are not included in the suggestions.`);
  if(!unknown.length && names.length>=2){
    if(!engage.length)notes.push('Composition gap: no reviewed initiation or lockdown tool in these picks. Add a setup ritualist or plan control items to secure damage windows.');
    if(!support.length)notes.push('Composition gap: these picks lack a reviewed ally support tool. Plan sustain and a way to disengage.');
  }
  if(names.length<2)notes.push('Pick a second distinct ritualist to evaluate pair compatibility.');
  if(tied.length)notes.push(`Provisional picks for ${tied.join(', ')}: equal priorities use the first roster entry. Set one higher priority to analyze the intended pick.`);
  return notes;
}

function quickDraftFeedback(players, team) {
  const topPick=player=>Object.values(player.roster || {}).sort((a,b)=>(b.priority || 0)-(a.priority || 0))[0]?.hero;
  const picks=players.filter(player=>player.team===team).map(topPick).filter(Boolean);
  if(picks.some(name=>!ritualistKits[name]))return [{label:'Some picks are unreviewed',suggestion:'Role feedback is unavailable for this lineup.',warning:false}];
  const taken=new Set(players.filter(player=>['sapphire','amber'].includes(player.team)).map(topPick).filter(Boolean));
  const notes=[];
  const pickRitualists=['Bebop','Holliday','Mo & Krill','Paradox','Wraith','Warden','Silver','Sinclair','Paige','Vyper','Venator'];
  const coversRole=(name,role)=>role==='pick'?pickRitualists.includes(name):role==='damage'?!!(ritualistKits[name].damage || ritualistKits[name].area):!!ritualistKits[name][role];
  for(const [role,label,preferred] of [
    ['pick','Pick / catch',pickRitualists],
    ['frontline','Frontline / tanks',['Abrams','Mo & Krill','Victor','Billy','Rat King','Kelvin','Dynamo','Warden','Baba']],
    ['damage','Damage',['Haze','Seven','Wraith','Infernus','Lady Geist','Vindicta']],
    ['support','Support',['Ivy','Paige','Kelvin','Rem','Dynamo','McGinnis','Viscous','Nurse Harrow','Solomon']]
  ]){
    const covering=[...new Set(picks.filter(name=>coversRole(name,role)))];
    if(covering.length){
      notes.push({label,suggestion:covering.join(', '),warning:false,covered:true});
      continue;
    }
    const candidates=[...new Set([...preferred,...Object.keys(ritualistKits).filter(name=>coversRole(name,role))])];
    const suggestion=candidates.find(name=>!taken.has(name));
    notes.push({label,suggestion:suggestion?`Try ${suggestion}.`:'All suggested ritualists are already picked. Coordinate a swap.',warning:true,covered:false});
  }
  return notes;
}

// Conservative draft heuristics, not match-duration win-rate predictions.
// Reference: https://deadlockrecommender.com/Entities (reviewed 2026-12-07).
// Early Pressure and On-Hit Scaling/Hard Carry tags anchor the two leanings;
// other kits remain flexible because their builds can change their timing.
const ritualistTiming = {
  early: ['Abrams','Billy','Holliday','Infernus'],
  late: ['Haze','Seven','Wraith','Victor','Lady Geist']
};
function teamTimingFeedback(players, team) {
  const own=players.filter(player=>player.team===team);
  const picks=[];let tied=false;
  for(const player of own){
    const entries=Object.values(player.roster || {}).sort((a,b)=>(b.priority || 0)-(a.priority || 0));
    if(!entries[0]?.hero)continue;
    picks.push(entries[0].hero);
    if(entries.length>1 && (entries[0].priority || 0)===(entries[1].priority || 0))tied=true;
  }
  if(!picks.length)return {label:'Waiting for picks',kind:'neutral',detail:'Select ritualists to see your team’s timing.',plan:'',provisional:false};
  if(picks.some(name=>!ritualistKits[name]))return {label:'Timing unavailable',kind:'neutral',detail:'Some selected ritualists have not been reviewed.',plan:'',provisional:true};
  const unique=[...new Set(picks)];
  const early=unique.filter(name=>ritualistTiming.early.includes(name));
  const late=unique.filter(name=>ritualistTiming.late.includes(name));
  const kind=early.length>late.length?'early':late.length>early.length?'late':early.length?'mixed':'flexible';
  const labels={early:'Early-pressure lean',late:'Late-scaling lean',mixed:'Mixed timing',flexible:'Build-dependent timing'};
  const plans={early:'Look for early fights and turn leads into objectives.',late:'Protect your farming time and group when core items are ready.',mixed:'Use the early pressure to create space for your scaling picks.',flexible:'Coordinate item spikes; the selected builds will decide when to push.'};
  const reasons=[];
  if(early.length)reasons.push(`Early pressure: ${early.join(', ')}.`);
  if(late.length)reasons.push(`Scaling: ${late.join(', ')}.`);
  if(!reasons.length)reasons.push('These picks do not give a clear early or late lean.');
  return {label:labels[kind],kind,detail:reasons.join(' '),plan:plans[kind],provisional:own.length<6 || picks.length<own.length || tied};
}
