import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boatWithLock, client, db, newUser, slot, useServer } from './helpers.ts';

useServer();

test('varaus: säännöt ja hinnan tarkistus', async () => {
  const [owner, renter] = [await newUser(), await newUser()];
  const boat = await boatWithLock(owner);
  const book = (c: any, input: object) => c.call('POST', '/bookings', input);
  assert.equal((await book(client(), slot(boat.id, 1, 2))).status, 401);
  assert.match((await book(owner, slot(boat.id, 1, 2))).body.error, /omaa venettäsi/);
  assert.equal((await book(renter, slot(boat.id, -2, 4))).status, 400);
  assert.equal((await book(renter, slot(boat.id, 1, 0.5, 400))).status, 400);
  assert.equal((await book(renter, slot(boat.id, 1, 15 * 24, 45000))).status, 400);
  assert.match((await book(renter, slot(boat.id, 1, 2, 1))).body.error, /Hinta on muuttunut/);
  const ok = await book(renter, slot(boat.id, 1, 2));
  assert.equal(ok.status, 201);
  assert.equal(ok.body.booking.paymentInfo, 'MobilePay 040 1234567');
});

test('kymmenestä samanaikaisesta varauksesta vain yksi onnistuu', async () => {
  const owner = await newUser();
  const boat = await boatWithLock(owner);
  const renters = await Promise.all(Array.from({ length: 10 }, () => newUser()));
  const results = await Promise.all(renters.map((r, i) => r.call('POST', '/bookings', slot(boat.id, 5 + i * 0.1, 3))));
  assert.deepEqual(results.map((r) => r.status).sort(), [201, ...Array(9).fill(409)]);
});

test('peruminen vapauttaa ajan, ja vain osapuoli voi perua', async () => {
  const [owner, renter, other] = [await newUser(), await newUser(), await newUser()];
  const boat = await boatWithLock(owner);
  const k = (await renter.call('POST', '/bookings', slot(boat.id, 3, 2))).body.booking;
  assert.equal((await other.call('POST', `/bookings/${k.id}/cancel`)).status, 404);
  assert.equal((await other.call('GET', `/bookings/${k.id}`)).status, 404);
  assert.equal((await other.call('POST', '/bookings', slot(boat.id, 3, 2))).status, 409);
  assert.equal((await owner.call('POST', `/bookings/${k.id}/cancel`)).status, 200);
  assert.equal((await other.call('POST', '/bookings', slot(boat.id, 3, 2))).status, 201);
});

test('arvostelu vain palautetusta vuokrauksesta, ja vain kerran', async () => {
  const [owner, renter] = [await newUser(), await newUser('Veera Vuokraaja')];
  const boat = await boatWithLock(owner);
  const k = (await renter.call('POST', '/bookings', slot(boat.id, 0, 2))).body.booking;
  const review = { rating: 5, condition: 3, comment: 'Kevyt soutaa.' };
  assert.equal((await renter.call('POST', `/bookings/${k.id}/review`, review)).status, 409);
  await renter.call('POST', `/bookings/${k.id}/unlock`);
  await boat.report('unlocked');
  assert.equal((await renter.call('POST', `/bookings/${k.id}/return`)).status, 200);
  assert.equal((await owner.call('POST', `/bookings/${k.id}/review`, review)).status, 404);
  assert.equal((await renter.call('POST', `/bookings/${k.id}/review`, review)).status, 201);
  assert.equal((await renter.call('POST', `/bookings/${k.id}/review`, review)).status, 409);
  const { boat: pub, reviews } = (await client().call('GET', `/boats/${boat.id}`)).body;
  assert.deepEqual([pub.rating, pub.renterCondition, pub.reviewCount], [5, 3, 1]);
  assert.equal(reviews[0].author, 'Veera');
});

test('tavoittamatonta venettä ei voi varata', async () => {
  const [owner, renter] = [await newUser(), await newUser()];
  const boat = await boatWithLock(owner);
  await db.query(`update locks set seen_at = now() - interval '2 hours' where boat_id = $1`, [boat.id]);
  const res = await renter.call('POST', '/bookings', slot(boat.id, 1, 2));
  assert.equal(res.status, 409);
  assert.match(res.body.error, /lukkoon/);
});

test('ajan vaihto: omalle ajalle saa limittyä, toisen ajalle ei', async () => {
  const [owner, renter, other] = [await newUser(), await newUser(), await newUser()];
  const boat = await boatWithLock(owner);
  const k = (await renter.call('POST', '/bookings', slot(boat.id, 3, 2))).body.booking;
  await other.call('POST', '/bookings', slot(boat.id, 8, 2));
  const change = (c: any, startInH: number, hours: number, cents?: number) => c.call('POST', `/bookings/${k.id}/change`, slot(boat.id, startInH, hours, cents));
  assert.equal((await change(renter, 4, 3)).status, 200);
  assert.match((await change(renter, 7, 2)).body.error, /jo varattu/);
  assert.match((await change(renter, 4, 2, 1)).body.error, /Hinta on muuttunut/);
  assert.equal((await change(renter, -2, 3)).status, 400);
  assert.equal((await change(owner, 5, 2)).status, 404);
  assert.equal((await change(other, 5, 2)).status, 404);
  const now = (await renter.call('GET', `/bookings/${k.id}`)).body.booking;
  assert.equal(now.status, 'confirmed', 'epäonnistunut vaihto jättää varauksen voimaan');
  assert.equal(now.totalCents, 2400);
  assert.equal(new Date(now.endsAt).getTime() - new Date(now.startsAt).getTime(), 3 * 3_600_000);
  assert.equal((await other.call('POST', '/bookings', slot(boat.id, 2.5, 1))).status, 201, 'vanha aika vapautui');
  await renter.call('POST', `/bookings/${k.id}/cancel`);
  assert.equal((await change(renter, 20, 2)).status, 409);
});
