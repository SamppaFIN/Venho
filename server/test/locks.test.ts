import assert from 'node:assert/strict';
import { test } from 'node:test';
import { base, boatWithLock, client, db, HOME, newUser, slot, south, useServer } from './helpers.ts';

useServer();

const alertKinds = async (owner: any, boatId: number) =>
  (await owner.call('GET', '/my/boats')).body.boats.find((b: any) => b.id === boatId).alerts.map((a: any) => a.kind).sort();
const sweep = async () => (await import('../src/locks/service.ts')).sweep();

test('koko vuokraus: avaus, tauko, alueelta poistuminen, palautus', async () => {
  const [owner, renter] = [await newUser(), await newUser()];
  const boat = await boatWithLock(owner);
  const k = (await renter.call('POST', '/bookings', slot(boat.id, 0, 2))).body.booking;
  const act = (what: string) => renter.call('POST', `/bookings/${k.id}/${what}`);
  const get = async () => (await renter.call('GET', `/bookings/${k.id}`)).body;

  assert.equal((await boat.report('locked')).desiredState, 'locked');
  assert.equal((await act('unlock')).status, 200);
  assert.deepEqual((await get()).booking.lock.state, 'locked', 'auki vasta lukon vahvistuksesta');
  assert.equal((await boat.report('locked')).desiredState, 'unlocked');
  await boat.report('unlocked');
  assert.equal((await get()).booking.lock.state, 'unlocked');

  await boat.report('unlocked', south(500));
  assert.deepEqual(await alertKinds(owner, boat.id), []);
  const pub = (await client().call('GET', `/boats/${boat.id}`)).body.boat;
  assert.equal(pub.status, 'rented');
  assert.equal(pub.lat, HOME.lat, 'vuokraajan sijainti ei näy muille');

  await boat.report('unlocked', south(1040), 100);
  assert.deepEqual(await alertKinds(owner, boat.id), [], 'epätarkka paikannus ei hälytä');
  await boat.report('unlocked', south(1100));
  await boat.report('unlocked', south(1150));
  assert.deepEqual(await alertKinds(owner, boat.id), ['outside'], 'yksi hälytys');
  assert.deepEqual((await get()).booking.alerts, ['outside']);
  await boat.report('unlocked', south(900));
  assert.deepEqual(await alertKinds(owner, boat.id), [], 'hälytys kuittaantuu paluusta');

  assert.equal((await act('lock')).status, 200);
  assert.equal((await boat.report('unlocked', south(900))).desiredState, 'locked');
  assert.equal((await get()).booking.status, 'active');
  await act('unlock');

  const early = await act('return');
  assert.equal(early.status, 409);
  assert.match(early.body.error, /900 metrin/);
  await boat.report('unlocked', south(40));
  assert.equal((await act('return')).status, 200);
  assert.equal((await boat.report('unlocked', HOME)).desiredState, 'locked');
  assert.equal((await act('unlock')).status, 409, 'lukko ei aukea palautuksen jälkeen');
  assert.ok((await get()).track.length === 0 && (await get()).booking.position === null);
});

test('lukko ei aukea ennen alkua, väärälle käyttäjälle eikä edellisen ollessa vesillä', async () => {
  const [owner, first, second] = [await newUser(), await newUser(), await newUser()];
  const boat = await boatWithLock(owner);
  const a = (await first.call('POST', '/bookings', slot(boat.id, 0, 1))).body.booking;
  const b = (await second.call('POST', '/bookings', slot(boat.id, 1.01, 2))).body.booking;
  assert.match((await second.call('POST', `/bookings/${b.id}/unlock`)).body.error, /vasta/);
  assert.equal((await second.call('POST', `/bookings/${a.id}/unlock`)).status, 404);
  assert.equal((await owner.call('POST', `/bookings/${a.id}/unlock`)).status, 404);
  await first.call('POST', `/bookings/${a.id}/unlock`);

  await db.query(`update bookings set starts_at = starts_at - interval '90 minutes', ends_at = ends_at - interval '90 minutes' where id = $1`, [a.id]);
  await db.query(`update bookings set starts_at = starts_at - interval '61 minutes' where id = $1`, [b.id]);
  assert.match((await second.call('POST', `/bookings/${b.id}/unlock`)).body.error, /Edellinen vuokraaja/);
  await sweep();
  assert.deepEqual(await alertKinds(owner, boat.id), ['late']);
  assert.equal((await owner.call('POST', `/bookings/${a.id}/return`)).status, 200, 'omistaja voi päättää vuokrauksen');
  assert.equal((await second.call('POST', `/bookings/${b.id}/unlock`)).status, 200);
});

test('luvaton siirto ja auki jäänyt lukko hälyttävät omistajalle', async () => {
  const owner = await newUser();
  const boat = await boatWithLock(owner);
  await boat.report('locked', south(400));
  assert.deepEqual(await alertKinds(owner, boat.id), ['moved']);
  const pub = (await client().call('GET', `/boats/${boat.id}`)).body.boat;
  assert.deepEqual([pub.status, pub.lat], ['unavailable', HOME.lat]);
  await boat.report('unlocked');
  await sweep();
  assert.deepEqual(await alertKinds(owner, boat.id), ['open']);
  await boat.report('locked');
  assert.deepEqual(await alertKinds(owner, boat.id), []);
});

test('siivous: vanhat reitit poistuvat ja käyttämätön varaus vanhenee', async () => {
  const [owner, renter] = [await newUser(), await newUser()];
  const boat = await boatWithLock(owner);
  const k = (await renter.call('POST', '/bookings', slot(boat.id, 0, 1))).body.booking;
  await db.query(`insert into positions (boat_id, booking_id, lat, lng, at) values ($1, $2, 61.48, 23.7, now() - interval '31 days'), ($1, $2, 61.48, 23.7, now())`, [boat.id, k.id]);
  await db.query(`update bookings set starts_at = now() - interval '3 hours', ends_at = now() - interval '1 hour' where id = $1`, [k.id]);
  await sweep();
  assert.equal((await db.query('select 1 from positions where booking_id = $1', [k.id])).rowCount, 1);
  assert.equal((await renter.call('GET', `/bookings/${k.id}`)).body.booking.status, 'expired');
});

test('laiterajapinta vaatii avaimen', async () => {
  const res = await fetch(`${base}/device/telemetry`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${'x'.repeat(43)}` }, body: '{"state":"locked"}',
  });
  assert.equal(res.status, 401);
});

test('tapahtumavirta: elävä sijainti menee vain vuokraajalle ja omistajalle', async () => {
  const [owner, renter, other] = [await newUser(), await newUser(), await newUser()];
  const boat = await boatWithLock(owner);
  const listen = async (cookie: string) => {
    const stop = new AbortController();
    const res = await fetch(`${base}/stream`, { headers: { Cookie: cookie }, signal: stop.signal });
    let text = '';
    const done = (async () => {
      const decoder = new TextDecoder();
      try { for await (const chunk of res.body!) text += decoder.decode(chunk, { stream: true }); } catch { /* suljettu */ }
    })();
    return { read: async () => { await new Promise((r) => setTimeout(r, 150)); stop.abort(); await done; return text; } };
  };
  const streams = await Promise.all([owner, renter, other].map((u) => listen(u.cookie)));
  const k = (await renter.call('POST', '/bookings', slot(boat.id, 0, 1))).body.booking;
  await renter.call('POST', `/bookings/${k.id}/unlock`);
  await boat.report('unlocked', south(300));
  const [o, r, x] = await Promise.all(streams.map((s) => s.read()));
  assert.match(o!, /event: position/);
  assert.match(r!, /event: position/);
  assert.match(x!, /event: boat/);
  assert.doesNotMatch(x!, /event: position/);
});

test('samanaikaiset tilailmoitukset ja lukon komennot eivät lukkiudu', async () => {
  const [owner, renter] = [await newUser(), await newUser()];
  const boat = await boatWithLock(owner);
  const k = (await renter.call('POST', '/bookings', slot(boat.id, 0, 2))).body.booking;
  await renter.call('POST', `/bookings/${k.id}/unlock`);
  for (let i = 0; i < 25; i++) {
    const [a, b, c] = await Promise.all([
      boat.report('unlocked'),
      renter.call('POST', `/bookings/${k.id}/${i % 2 ? 'lock' : 'unlock'}`),
      boat.report('unlocked', south(i * 10)),
    ]);
    assert.ok(a.desiredState && c.desiredState, JSON.stringify([a, c]));
    assert.equal(b.status, 200);
  }
});
