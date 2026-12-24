import type { AddressInfo } from 'node:net';
import { after, before } from 'node:test';
import pg from 'pg';
import '../src/env.ts';

/** Jokainen testitiedosto saa oman tietokannan, joten tiedostot voi ajaa rinnakkain. */
const adminUrl = process.env.DATABASE_URL ?? 'postgres://venho:venho@localhost:5432/venho';
const dbName = `venho_test_${process.pid}_${Date.now()}`;
const url = new URL(adminUrl);
url.pathname = `/${dbName}`;
process.env.DATABASE_URL = url.href;

async function admin(sql: string) {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  await client.query(sql);
  await client.end();
}

export const HOME = { lat: 61.4896, lng: 23.75319 };
export const HOUR = 3_600_000;
/** Piste annetun metrimäärän päässä kotirannasta etelään. */
export const south = (m: number) => ({ lat: HOME.lat - m / 111_195, lng: HOME.lng });

export interface Client {
  id: number;
  call(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }>;
}

export let base = '';
export let db: pg.Pool;
let close: () => Promise<void>;

export function useServer(options = { loginLimit: 1000 }) {
  before(async () => {
    await admin(`create database ${dbName}`);
    const { migrate, pool } = await import('../src/db.ts');
    const { createApp } = await import('../src/app.ts');
    const { closeStreams } = await import('../src/events.ts');
    await migrate();
    db = pool;
    const server = createApp(options).listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://localhost:${(server.address() as AddressInfo).port}/api`;
    close = async () => {
      closeStreams();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await pool.end();
      await admin(`drop database ${dbName} with (force)`);
    };
  });
  after(() => close());
}

export function client(): Client & { cookie: string } {
  const self = {
    id: 0,
    cookie: '',
    async call(method: string, path: string, body?: unknown) {
      const res = await fetch(base + path, {
        method,
        headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(self.cookie ? { Cookie: self.cookie } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const set = res.headers.getSetCookie()[0];
      if (set) self.cookie = set.split(';')[0]!;
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    },
  };
  return self;
}

let n = 0;
export async function newUser(name = 'Testi Käyttäjä') {
  const c = client();
  const res = await c.call('POST', '/auth/register', { email: `u${++n}@example.com`, name, phone: '040 1234567', password: 'pitkasalasana' });
  if (res.status !== 201) throw new Error(JSON.stringify(res));
  c.id = res.body.user.id;
  return c;
}

export const boatInput = (extra: object = {}) => ({
  name: 'Tyyni', place: 'Eteläpuisto', description: 'Puinen soutuvene', seats: 4, lengthCm: 480, lifeJackets: 4,
  condition: 4, conditionNote: '', hourlyCents: 800, dailyCents: 3000, paymentInfo: 'MobilePay 040 1234567',
  homeLat: HOME.lat, homeLng: HOME.lng, radiusM: 1000, listed: true, ...extra,
});

/** Vene, johon on liitetty lukko. Lukko ilmoittautuu laiterajapinnan kautta kuten oikea laite. */
export async function boatWithLock(owner: Client, extra: object = {}) {
  const { createLock } = await import('../src/locks/service.ts');
  const lock = await createLock(db, { simulated: false });
  const boat = await owner.call('POST', '/boats', boatInput(extra));
  const paired = await owner.call('POST', `/boats/${boat.body.id}/lock`, { code: lock.pairingCode });
  if (paired.status !== 201) throw new Error(JSON.stringify(paired));
  const report = async (state: 'locked' | 'unlocked', pos = HOME, accuracyM = 5) => {
    const res = await fetch(`${base}/device/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${lock.deviceKey}` },
      body: JSON.stringify({ state, battery: 80, fix: { ...pos, accuracyM } }),
    });
    return (await res.json()) as { desiredState: string };
  };
  await report('locked');
  return { id: boat.body.id as number, report, lock };
}

export const slot = (boatId: number, startInH: number, hours: number, expectedCents = hours * 800) => {
  const start = Date.now() + startInH * HOUR;
  return { boatId, startsAt: new Date(start).toISOString(), endsAt: new Date(start + hours * HOUR).toISOString(), expectedCents };
};
