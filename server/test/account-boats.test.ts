import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { base, boatInput, boatWithLock, client, HOUR, newUser, useServer } from './helpers.ts';

useServer({ loginLimit: 12 });

test('tili: rekisteröinti, uloskirjautuminen, väärä salasana ja yritysraja', async () => {
  const user = await newUser();
  assert.equal((await user.call('GET', '/auth/me')).body.user.id, user.id);
  const email = (await user.call('GET', '/auth/me')).body.user.email;
  const old = user.cookie;
  await user.call('POST', '/auth/logout');
  user.cookie = old;
  assert.equal((await user.call('GET', '/auth/me')).body.user, null, 'vanha istunto ei kelpaa');

  const c = client();
  assert.equal((await c.call('POST', '/auth/login', { email, password: 'vaara-salasana' })).status, 401);
  assert.equal((await c.call('POST', '/auth/login', { email: email.toUpperCase(), password: 'pitkasalasana' })).status, 200);
  const dup = await client().call('POST', '/auth/register', { email, name: 'Toinen', phone: '0401234567', password: 'pitkasalasana' });
  assert.equal(dup.status, 409);
});

test('vene näkyy kartalla vasta, kun lukko on ottanut yhteyttä', async () => {
  const owner = await newUser('Aino Omistaja');
  const draft = await owner.call('POST', '/boats', boatInput());
  const ids = async () => (await client().call('GET', '/boats')).body.boats.map((b: any) => b.id);
  assert.ok(!(await ids()).includes(draft.body.id));
  assert.equal((await owner.call('POST', `/boats/${draft.body.id}/lock`, { code: 'AAAAA-BBBBB' })).status, 400);

  const boat = await boatWithLock(owner);
  assert.ok((await ids()).includes(boat.id));
  const reuse = await owner.call('POST', `/boats/${draft.body.id}/lock`, { code: boat.lock.pairingCode });
  assert.equal(reuse.status, 400, 'samaa lukkoa ei voi liittää kahteen veneeseen');

  const pub = (await client().call('GET', `/boats/${boat.id}`)).body.boat;
  assert.equal(pub.ownerName, 'Aino');
  assert.ok(!JSON.stringify(pub).includes('1234567'), 'puhelin ja maksuohje eivät näy julkisesti');
});

test('vain omistaja muokkaa, ja kotirannan pitää olla pilottialueella', async () => {
  const [owner, other] = [await newUser(), await newUser()];
  const boat = await boatWithLock(owner);
  assert.equal((await other.call('PUT', `/boats/${boat.id}`, boatInput())).status, 404);
  assert.equal((await client().call('PUT', `/boats/${boat.id}`, boatInput())).status, 401);
  assert.equal((await owner.call('PUT', `/boats/${boat.id}`, boatInput({ hourlyCents: 1200 }))).status, 200);
  const far = await owner.call('POST', '/boats', boatInput({ homeLat: 60.17, homeLng: 24.94 }));
  assert.equal(far.status, 400);
  assert.match(far.body.error, /Pyhäjärven/);
});

test('kuva: metatiedot poistuvat ja väärä tiedosto hylätään', async () => {
  const owner = await newUser();
  const boat = await boatWithLock(owner);
  const upload = (body: Buffer) => fetch(`${base}/boats/${boat.id}/photos`, {
    method: 'POST', headers: { 'Content-Type': 'image/jpeg', Cookie: owner.cookie }, body: new Uint8Array(body),
  });
  const jpeg = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#357' } })
    .withExif({ IFD0: { Copyright: 'salainen' } }).jpeg().toBuffer();
  const res = await upload(jpeg);
  assert.equal(res.status, 201);
  const { id } = (await res.json()) as { id: number };
  const stored = Buffer.from(await (await fetch(`${base}/photos/${id}`)).arrayBuffer());
  const meta = await sharp(stored).metadata();
  assert.equal(meta.width, 1600);
  assert.equal(meta.exif, undefined);
  assert.equal((await upload(Buffer.from('<svg onload=alert(1)>'))).status, 400);
});

test('haku ajankohdalla: vierekkäinen varaus ei estä', async () => {
  const [owner, renter] = [await newUser(), await newUser()];
  const boat = await boatWithLock(owner);
  const t = Math.ceil(Date.now() / HOUR) * HOUR + 24 * HOUR;
  const iso = (h: number) => new Date(t + h * HOUR).toISOString();
  const k = await renter.call('POST', '/bookings', { boatId: boat.id, startsAt: iso(2), endsAt: iso(4), expectedCents: 1600 });
  assert.equal(k.status, 201);
  const status = async (a: number, b: number) =>
    (await client().call('GET', `/boats?from=${iso(a)}&to=${iso(b)}`)).body.boats.find((x: any) => x.id === boat.id).status;
  assert.equal(await status(0, 2), 'available');
  assert.equal(await status(4, 6), 'available');
  assert.equal(await status(1, 3), 'rented');
});
