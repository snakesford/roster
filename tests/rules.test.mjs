import {readFile} from 'node:fs/promises';
import {before, after, beforeEach, test} from 'node:test';
import assert from 'node:assert/strict';
import {initializeTestEnvironment, assertFails, assertSucceeds} from '@firebase/rules-unit-testing';
import {ref, set, get, runTransaction, update, remove, onValue} from 'firebase/database';
import {changePlayer, newPlayer, joinMatch, bootPlayer, closeMatch, leaveMatch, createMatchCode, requestSwap, acceptSwap, cancelSwap} from '../dist/js/match-model.mjs';
let env;
const id = 'abcdefghijklmnopqrst';
const path = `matches/${id}`;
const db = uid => env.authenticatedContext(uid).database();
const initial = () => ({owner:'alice',slots:{'0':'alice'},allowDuplicates:false,players:{alice:newPlayer('Alice')}});
test('generated match codes support atomic creation and joining without replacing a lobby', async () => {
 const code = createMatchCode();
 const target = ref(db('alice'), `matches/${code}`);
 const create = () => runTransaction(target, value => value === null ? initial() : undefined, {applyLocally:false});
 assert.equal((await create()).committed, true);
 assert.equal((await create()).committed, false);
 const joined = await runTransaction(ref(db('bob'), `matches/${code}`), value => joinMatch(value, 'bob', 'Bob'), {applyLocally:false});
 assert.equal(joined.committed, true);
 assert.equal(joined.snapshot.val().players.bob.name, 'Bob');
});
before(async () => { env = await initializeTestEnvironment({projectId:'demo-deadlock-scrims', database:{host:'127.0.0.1',port:9000,rules:await readFile('database.rules.json','utf8')}}); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearDatabase(); await set(ref(db('alice'),path),initial()); await set(ref(db('bob'),path),joinMatch(initial(),'bob','Bob')); });
test('authenticated link reads, own join, denied listing and anonymous access',async () => {
 await assertSucceeds(get(ref(db('bob'),path)));
 await assertFails(get(ref(db('bob'),'matches')));
 await assertFails(get(ref(env.unauthenticatedContext().database(),path)));
 await assertFails(set(ref(db('eve'),`${path}/players/other`),newPlayer('Other')));
 await assertFails(set(ref(db('eve'),'matches/zzzzzzzzzzzzzzzzzzzz/players/eve'),newPlayer('Eve')));
});
test('injection-like names are literal data; object inputs and extra fields are denied', async () => {
 const name = "Robert'); DROP TABLE players;--";
 await assertSucceeds(set(ref(db('bob'), `${path}/players/bob/name`), name));
 const state = (await get(ref(db('alice'), path))).val();
 assert.equal(state.players.bob.name, name);
 assert.equal(state.players.alice.name, 'Alice');
 assert.equal(state.owner, 'alice');
 assert.throws(() => set(ref(db('bob'), `${path}/players/bob/name`), {$ne:null}), /invalid key/);
 for (const invalid of [{query:'SELECT * FROM players'}, {'.sv':'timestamp'}, 123, '', 'x'.repeat(61)]) {
   await assertFails(set(ref(db('bob'), `${path}/players/bob/name`), invalid));
 }
 await assertFails(update(ref(db('bob'), `${path}/players/bob`), {query:'DROP TABLE players'}));
});
test('own updates and owner override; no other edits, escalation or deletion',async () => {
 await assertSucceeds(update(ref(db('bob'),`${path}/players/bob`),{ready:true}));
 await assertFails(update(ref(db('bob'),`${path}/players/alice`),{ready:true}));
 await assertSucceeds(update(ref(db('alice'),`${path}/players/bob`),{team:'amber'}));
 await assertFails(set(ref(db('bob'),`${path}/owner`),'bob'));
 await assertFails(remove(ref(db('bob'),`${path}/players/alice`)));
 await assertFails(remove(ref(db('alice'),path)));
 await assertFails(update(ref(db('bob'),`${path}/players/bob`),{ready:'yes'}));
 await assertFails(update(ref(db('bob'),`${path}/players/bob`),{admin:true}));
});
test('atomic competing picks: exactly one wins; direct duplicate writes fail',async () => {
 const pick = actor => runTransaction(ref(db(actor),path),value => { try { return value ? changePlayer(value,actor,actor,{hero:'Haze'}) : value; } catch { return undefined; } },{applyLocally:false});
 const results = await Promise.allSettled([pick('alice'),pick('bob')]);
 assert.equal(results.filter(r=>r.status==='fulfilled' && r.value.committed && r.value.snapshot.val()?.claims?.Haze).length,1);
 const state=(await get(ref(db('alice'),path))).val();
 const loser=state.claims.Haze==='alice'?'bob':'alice';
 await assertFails(update(ref(db(loser),`${path}/players/${loser}`),{hero:'Haze'}));
 await assertFails(set(ref(db(loser),`${path}/claims/Haze`),loser));
});
test('cannot delete and replace another member or bypass claims via a root write',async () => {
 const state=(await get(ref(db('bob'),path))).val();
 delete state.players.alice; state.players.eve=newPlayer('Eve');
 await assertFails(set(ref(db('bob'),path),state));
 const duplicate=initial();duplicate.players.bob={...newPlayer('Bob'),hero:'Haze'};duplicate.players.alice.hero='Haze';duplicate.claims={Haze:'alice'};
 await assertFails(set(ref(db('alice'),path),duplicate));
});
test('claims cannot be deleted or reassigned while the owning player still holds the hero',async () => {
 const state=(await get(ref(db('alice'),path))).val();
 await set(ref(db('alice'),path),changePlayer(state,'alice','alice',{hero:'Haze'}));
 await assertFails(remove(ref(db('bob'),`${path}/claims`)));
 await assertFails(remove(ref(db('alice'),`${path}/claims/Haze`)));
 await assertFails(update(ref(db('bob'),path),{'players/bob/hero':'Haze','claims/Haze':'bob'}));
 const picked=(await get(ref(db('alice'),path))).val();
 await assertSucceeds(set(ref(db('alice'),path),changePlayer(picked,'alice','alice',{hero:'Abrams'})));
});
test('independent matches, duplicate mode, invalid hero and settings edits',async () => {
 const other='matches/uvwxyzabcdefghijklmn';
 const duplicate=initial();duplicate.allowDuplicates=true;
 await set(ref(db('alice'),other),duplicate);
 await set(ref(db('bob'),other),joinMatch(duplicate,'bob','Bob'));
 await assertSucceeds(update(ref(db('alice'),other),{'players/alice/hero':'Haze','players/bob/hero':'Haze'}));
 assert.equal((await get(ref(db('alice'),path))).val().players.alice.hero,'');
 await assertFails(set(ref(db('bob'),`${path}/allowDuplicates`),true));
 await assertFails(set(ref(db('bob'),`${path}/players/bob/hero`),'Fake hero'));
 await assertFails(set(ref(db('bob'),`${path}/players/bob/team`),'invalid'));
});

test('listeners receive remote changes and a fresh client restores saved selections', async () => {
 const observer=db('bob');
 let unsubscribe;
 const observed=new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(new Error('Remote update was not delivered')),5000);
   unsubscribe=onValue(ref(observer,path),snapshot=>{
     if(snapshot.val()?.players.alice.hero==='Haze') {clearTimeout(timer);resolve(snapshot.val());}
   },reject);
 });
 try {
   const state=(await get(ref(db('alice'),path))).val();
   await set(ref(db('alice'),path),changePlayer(state,'alice','alice',{hero:'Haze',team:'amber'}));
   const remote=await observed;
   assert.equal(remote.players.alice.team,'amber');
   const refreshed=env.authenticatedContext('alice').database();
   assert.equal((await get(ref(refreshed,path))).val().players.alice.hero,'Haze');
 } finally {unsubscribe?.();}
});

test('named lobbies validate names and preserve them through joins and player updates', async () => {
 const namedPath='matches/namedlobbyabcdefghij';
 const named={...initial(),name:'Friday night scrims'};
 for (const name of ['', 'x'.repeat(61), 123]) {
   await assertFails(set(ref(db('alice'),namedPath),{...named,name}));
 }
 await assertSucceeds(set(ref(db('alice'),namedPath),named));
 const joined=joinMatch(named,'bob','Bob');
 await assertSucceeds(set(ref(db('bob'),namedPath),joined));
 await assertSucceeds(set(ref(db('bob'),namedPath),changePlayer(joined,'bob','bob',{ready:true})));
 assert.equal((await get(ref(db('bob'),namedPath))).val().name,named.name);
 await assertFails(set(ref(db('bob'),`${namedPath}/name`),'Changed name'));
});

test('only host can boot; slot and hero are freed and the same player can rejoin', async () => {
 const joined=(await get(ref(db('alice'),path))).val();
 const picked=changePlayer(joined,'bob','bob',{hero:'Haze'});
 await set(ref(db('bob'),path),picked);
 const booted=bootPlayer(picked,'alice','bob');
 await assertFails(set(ref(db('eve'),path),booted));
 await assertFails(update(ref(db('alice'),path),{'players/alice':null,'slots/0':null}));
 await assertFails(remove(ref(db('alice'),`${path}/players/bob`)));
 await assertSucceeds(set(ref(db('alice'),path),booted));
 await assertFails(update(ref(db('bob'),`${path}/players/bob`),{ready:true}));
 const released=changePlayer(booted,'alice','alice',{hero:'Haze'});
 await assertSucceeds(set(ref(db('alice'),path),released));
 const rejoined=joinMatch(released,'bob','Bob');
 await assertSucceeds(set(ref(db('bob'),path),rejoined));
 assert.equal((await get(ref(db('bob'),path))).val().players.bob.slot,'1');
});

test('skill levels sync to other clients and persist for later joins', async () => {
 const host=db('alice');
 const guest=db('bob');
 assert.equal((await get(ref(guest,path))).val().players.bob.tier,'unsorted');
 let unsubscribe;
 const observed=new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(new Error('Skill level was not synced')),5000);
   unsubscribe=onValue(ref(guest,path),snapshot=>{
     if(snapshot.val()?.players.bob.tier==='high'){clearTimeout(timer);resolve();}
   },reject);
 });
 try {
   await assertSucceeds(update(ref(host,`${path}/players/bob`),{tier:'high'}));
   await observed;
 } finally {unsubscribe?.();}
 await assertFails(update(ref(guest,`${path}/players/alice`),{tier:'high'}));
 await assertFails(update(ref(guest,`${path}/players/bob`),{tier:'expert'}));
 const beforeJoin=(await get(ref(host,path))).val();
 await assertSucceeds(set(ref(db('eve'),path),joinMatch(beforeJoin,'eve','Eve')));
 const afterJoin=(await get(ref(db('eve'),path))).val();
 assert.equal(afterJoin.players.bob.tier,'high');
 assert.equal(afterJoin.players.eve.tier,'unsorted');
 await assertSucceeds(update(ref(guest,`${path}/players/bob`),{tier:'mid'}));
 assert.equal((await get(ref(host,path))).val().players.bob.tier,'mid');
});

test('host closure persists for everyone and blocks joins, edits, and reopening', async () => {
 await assertFails(set(ref(db('bob'),`${path}/closed`),true));
 await assertFails(set(ref(db('eve'),`${path}/closed`),true));
 const state=(await get(ref(db('alice'),path))).val();
 await assertSucceeds(set(ref(db('alice'),path),closeMatch(state,'alice')));
 assert.equal((await get(ref(db('bob'),path))).val().closed,true);
 await assertFails(set(ref(db('eve'),path),joinMatch(state,'eve','Eve')));
 await assertFails(update(ref(db('bob'),`${path}/players/bob`),{ready:true}));
 await assertFails(update(ref(db('alice'),`${path}/players/alice`),{tier:'high'}));
 await assertFails(remove(ref(db('alice'),`${path}/closed`)));
 await assertFails(set(ref(db('alice'),path),state));
});

test('members may leave and rejoin; host departure transfers ownership and last departure closes', async () => {
 const state=(await get(ref(db('alice'),path))).val();
 const picked=changePlayer(state,'bob','bob',{hero:'Haze'});
 await set(ref(db('bob'),path),picked);
 const left=leaveMatch(picked,'bob');
 await assertFails(set(ref(db('eve'),path),left));
 await assertSucceeds(set(ref(db('bob'),path),left));
 const rejoined=joinMatch(left,'bob','Bob');
 await assertSucceeds(set(ref(db('bob'),path),rejoined));
 const transferred=leaveMatch(rejoined,'alice');
 await assertFails(set(ref(db('bob'),path),transferred));
 await assertFails(set(ref(db('alice'),`${path}/owner`),'bob'));
 await assertSucceeds(set(ref(db('alice'),path),transferred));
 assert.equal((await get(ref(db('bob'),path))).val().owner,'bob');
 await assertFails(update(ref(db('alice'),`${path}/players/bob`),{tier:'high'}));
 await assertSucceeds(set(ref(db('bob'),path),leaveMatch(transferred,'bob')));
 const closed=(await get(ref(db('bob'),path))).val();
 assert.equal(closed.closed,true);
 assert.equal(closed.players,undefined);
 await assertFails(set(ref(db('bob'),path),transferred));
});

test('hero rosters and wins sync without allowing edits to other players', async () => {
 const roster={'0':{hero:'Haze',priority:2},'1':{hero:'Abrams',priority:1}};
 await assertSucceeds(update(ref(db('bob'),`${path}/players/bob`),{roster}));
 await assertFails(update(ref(db('bob'),`${path}/players/bob`),{wins:3}));
 await assertSucceeds(update(ref(db('alice'),`${path}/players/bob`),{wins:3}));
 await assertFails(update(ref(db('bob'),`${path}/players/bob`),{wins:2}));
 await assertFails(remove(ref(db('bob'),`${path}/players/bob/wins`)));
 const state=(await get(ref(db('alice'),path))).val();
 assert.equal(state.players.bob.roster[0].hero,'Haze');
 assert.equal(state.players.bob.wins,3);
 await assertSucceeds(set(ref(db('eve'),path),joinMatch(state,'eve','Eve',{favoriteHeroes:['Haze']})));
 await assertFails(update(ref(db('eve'),`${path}/players/bob`),{wins:4}));
 await assertFails(set(ref(db('eve'),`${path}/players/bob/roster/0/hero`),'Abrams'));
 await assertFails(remove(ref(db('eve'),`${path}/players/bob/roster`)));
 await assertFails(update(ref(db('bob'),`${path}/players/bob`),{wins:-1}));
 await assertFails(update(ref(db('bob'),`${path}/players/bob`),{wins:0.5}));
 await assertFails(set(ref(db('bob'),`${path}/players/bob/roster/3`),{hero:'Haze',priority:0}));
 await assertFails(set(ref(db('bob'),`${path}/players/bob/roster/0`),{hero:'Fake hero',priority:0}));
 await assertFails(set(ref(db('bob'),`${path}/players/bob/roster/0/priority`),3));
 await assertSucceeds(update(ref(db('alice'),`${path}/players/bob`),{wins:4}));
 await assertSucceeds(remove(ref(db('bob'),`${path}/players/bob/roster`)));
});

test('six-player team limit rejects direct writes and concurrent seventh members', async () => {
 for(const team of ['sapphire','amber']) {
  let state=initial();
  for(let i=1;i<8;i++)state=joinMatch(state,'p'+i,'Player '+i);
  const ids=Object.keys(state.players);
  for(const uid of ids.slice(0,5))state.players[uid].team=team;
  await env.withSecurityRulesDisabled(async context=>set(ref(context.database(),path),state));
  const results=await Promise.allSettled(ids.slice(5,7).map(uid=>update(ref(db(uid),`${path}/players/${uid}`),{team})));
  assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
  await assertFails(update(ref(db('alice'),`${path}/players/p7`),{team}));
  await assertSucceeds(update(ref(db('alice'),`${path}/players/alice`),{team:'unassigned'}));
  await assertSucceeds(update(ref(db('p7'),`${path}/players/p7`),{team}));
  const final=(await get(ref(db('alice'),path))).val();
  assert.equal(Object.values(final.players).filter(player=>player.team===team).length,6);
 }
});

test('swap consent is enforced and the recipient can exchange full-team positions atomically', async () => {
 let state=(await get(ref(db('alice'),path))).val();
 for(let i=2;i<12;i++){
  const uid='p'+i;
  state=joinMatch(state,uid,uid);
  await assertSucceeds(set(ref(db(uid),path),state));
 }
 for(const [uid,player] of Object.entries(state.players))player.team=Number(player.slot)<6?'sapphire':'amber';
 await assertSucceeds(set(ref(db('alice'),path),state));
 const pending=requestSwap(state,'bob','p6');
 await assertFails(set(ref(db('alice'),path),pending)); // Cannot forge Bob's consent.
 await assertSucceeds(set(ref(db('bob'),path),pending));
 const swapped=acceptSwap(pending,'p6');
 await assertFails(set(ref(db('bob'),path),swapped)); // Sender cannot accept.
 await assertFails(set(ref(db('p7'),path),swapped));
 await assertFails(remove(ref(db('p7'),`${path}/swap`)));
 const tampered=structuredClone(swapped);tampered.players.bob.name='Changed';
 await assertFails(set(ref(db('p6'),path),tampered));
 const partial=structuredClone(pending);partial.players.bob.team='amber';delete partial.swap;
 await assertFails(set(ref(db('p6'),path),partial));
 await assertSucceeds(set(ref(db('p6'),path),swapped));
 const result=(await get(ref(db('alice'),path))).val();
 assert.equal(result.players.bob.team,'amber');assert.equal(result.players.bob.slot,'6');
 assert.equal(result.players.p6.team,'sapphire');assert.equal(result.slots['1'],'p6');
 assert.equal(Object.values(result.players).filter(player=>player.team==='amber').length,6);
 const replay=structuredClone(state);
 await assertFails(set(ref(db('p6'),path),replay));
 const next=requestSwap(result,'bob','p7');
 await assertSucceeds(set(ref(db('bob'),path),next));
 await assertSucceeds(set(ref(db('p7'),path),cancelSwap(next,'p7')));
});

test('same-team swaps work and stale requests cannot be accepted', async () => {
 let state=(await get(ref(db('alice'),path))).val();
 state.players.alice.team='sapphire';state.players.bob.team='sapphire';
 await assertSucceeds(set(ref(db('alice'),path),state));
 let pending=requestSwap(state,'alice','bob');
 await assertSucceeds(set(ref(db('alice'),path),pending));
 await assertSucceeds(set(ref(db('bob'),path),acceptSwap(pending,'bob')));
 state=(await get(ref(db('alice'),path))).val();
 pending=requestSwap(state,'alice','bob');
 await assertSucceeds(set(ref(db('alice'),path),pending));
 await assertSucceeds(update(ref(db('bob'),`${path}/players/bob`),{team:'amber'}));
 await assertFails(set(ref(db('bob'),path),acceptSwap(pending,'bob')));
 const stale=(await get(ref(db('alice'),path))).val();
 await assertSucceeds(set(ref(db('bob'),path),leaveMatch(stale,'bob')));
 assert.equal((await get(ref(db('alice'),path))).val().swap,undefined);
});
