import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handle, tick } from '../src/demo/backend.ts';

const call = (method: string, path: string, body?: unknown) => handle(method, path, body) as Promise<any>;
const login = (who: 'vuokraaja' | 'omistaja') => call('POST', '/auth/login', { email: `${who}@venho.example` });
const H = 3_600_000;
const book = (boatId: number, inH: number, hours: number, expectedCents: number) =>
  call('POST', '/bookings', { boatId, startsAt: new Date(Date.now() + inH * H), endsAt: new Date(Date.now() + (inH + hours) * H), expectedCents });
const run = (n: number) => { for (let i = 0; i < n; i++) tick(); };

test('selaindemo: koko vuokraus samoilla säännöillä kuin palvelimella', async () => {
  await assert.rejects(book(1, 0, 2, 1800), /Kirjaudu/);
  assert.equal((await call('GET', '/boats')).boats.length, 10);
  await login('omistaja');
  await assert.rejects(book(1, 0, 2, 1800), /omaa venettäsi/);
  await login('vuokraaja');
  await assert.rejects(book(1, 0, 2, 1), /Hinta on muuttunut/);
  const { id } = (await book(1, 0, 2, 1800)).booking;
  await assert.rejects(book(1, 1, 2, 1800), /jo varattu/);
  const get = async () => (await call('GET', `/bookings/${id}`)).booking;

  await call('POST', `/bookings/${id}/unlock`);
  assert.deepEqual([(await get()).lock.state, (await get()).lock.desiredState], ['locked', 'unlocked']);
  await call('POST', `/demo/bookings/${id}/move`, { goal: 'outside' });
  run(60);
  assert.deepEqual((await get()).alerts, ['outside']);
  await assert.rejects(call('POST', `/bookings/${id}/return`), /metrin päässä/);
  const seen = (await call('GET', '/boats/1')).boat;
  assert.deepEqual([seen.status, seen.lat], ['rented', seen.homeLat], 'elävä sijainti ei näy julkisesti');

  await login('omistaja');
  assert.equal((await call('GET', '/my/boats')).boats[0].alerts[0].kind, 'outside');
  await assert.rejects(call('GET', `/bookings/${id}`), /ei löytynyt/);
  await login('vuokraaja');
  await call('POST', `/demo/bookings/${id}/move`, { goal: 'home' });
  run(60);
  await call('POST', `/bookings/${id}/return`);
  await call('POST', `/bookings/${id}/review`, { rating: 5, condition: 4, comment: 'Hyvä' });
  await assert.rejects(call('POST', `/bookings/${id}/review`, { rating: 5, condition: 4 }), /jo arvioinut/);
  assert.equal((await call('GET', '/boats/1')).boat.reviewCount, 4);
});

test('selaindemo: uusi vene tulee kartalle vasta lukon liittämisen jälkeen', async () => {
  await login('omistaja');
  const input = {
    name: 'Uusi', place: 'Ranta', description: '', seats: 2, lengthCm: null, lifeJackets: 0, condition: 3, conditionNote: '',
    hourlyCents: 500, dailyCents: null, paymentInfo: '', homeLat: 61.4896, homeLng: 23.7532, radiusM: 1000, listed: true,
  };
  await assert.rejects(call('POST', '/boats', { ...input, homeLat: 60.17, homeLng: 24.94 }), /Pyhäjärven/);
  const { id } = await call('POST', '/boats', input);
  const ids = async () => (await call('GET', '/boats')).boats.map((b: any) => b.id);
  assert.ok(!(await ids()).includes(id));
  await assert.rejects(call('POST', `/boats/${id}/lock`, { code: 'VÄÄRÄ' }), /Koodi/);
  const { demoPairingCode } = await call('POST', `/boats/${id}/lock-order`, { address: 'Rantatie 1' });
  await call('POST', `/boats/${id}/lock`, { code: demoPairingCode });
  assert.ok((await ids()).includes(id));
  await call('POST', '/demo/reset');
  assert.equal((await ids()).length, 10);
});
