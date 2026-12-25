import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BOATS } from '../../shared/demoData.ts';
import type { Boat } from '../src/api.ts';
import { FIRST_PLAN, rankBoats, startChoices, startWord, sunAdvice, understand } from '../src/plan.ts';

const now = new Date(2027, 6, 7, 16, 10); // keskiviikko
const boats = BOATS.map((b, i) => ({ id: i + 1, name: b.name, place: b.place }));
const read = (text: string) => {
  const r = understand(text, boats, now);
  if (!r || r === 'past') return r;
  const { start, ...rest } = r.plan;
  const at = start && `${start.getDate()}.${start.getMonth() + 1}. ${start.getHours()}:${String(start.getMinutes()).padStart(2, '0')}`;
  return { ...rest, ...('start' in r.plan ? { start: at } : {}), ...(r.notes.length ? { notes: r.notes } : {}) };
};

test('vapaa teksti: aika, kesto, väki, toive ja paikka', () => {
  const cases: [string, object | string | null][] = [
    ['huomenna viisi henkeä, halpa', { start: '8.7. 12:00', people: 5, pref: 'cheap' }],
    ['kaksi aikuista ja kolme lasta klo 21 kolmeksi tunniksi', { start: '7.7. 21:00', people: 5, hours: 3 }],
    ['yksin hatanpäältä tunniksi', { people: 1, hours: 1, boatId: 3 }],
    ['Perheelle huomenna illalla, paras.', { start: '8.7. 18:00', people: 4, pref: 'best' }],
    ['lauantaina klo 10.30 neljä tuntia', { start: '10.7. 10:30', hours: 4 }],
    ['keskiviikkona aamulla', { start: '14.7. 9:00' }],
    ['viikonloppuna vuorokaudeksi kahdelle', { start: '10.7. 12:00', hours: 24, people: 2 }],
    ['nyt 2h', { start: null, hours: 2 }],
    ['klo 9', { start: '8.7. 9:00' }],
    ['tänään klo 9', 'past'],
    ['eilen kahdelle', 'past'],
    ['viime lauantaina', 'past'],
    ['viimeistään klo 18 kahdelle', { start: '7.7. 18:00', people: 2 }],
    ['Tyynellä viideksi tunniksi', { boatId: 1, hours: 6 }],
    ['kolmelle Laukontorilta heti', { people: 3, boatId: 9, start: null }],
    ['ylihuomenna 3 henkeä 2 päivää', { start: '9.7. 12:00', people: 3, hours: 48 }],
    ['huomenna klo 14 neljälle alle 5 euroa pelastusliivit lapsille', { start: '8.7. 14:00', people: 4, max: { cents: 500, hourly: false, strict: true }, notes: ['Lasten liivien koot kannattaa varmistaa omistajalta.'] }],
    ['alle 4,50 € tunti', { max: { cents: 450, hourly: true, strict: true } }],
    ['alle viiden euron vene kahdelle', { people: 2, max: { cents: 500, hourly: false, strict: true } }],
    ['kahdelle max 20e huomenna', { start: '8.7. 12:00', people: 2, max: { cents: 2000, hourly: false, strict: false } }],
    ['halpa vene kympillä', { pref: 'cheap', max: { cents: 1000, hourly: false, strict: false } }],
    ['kolmelle enintään kymmenen euroa tunniksi', { people: 3, hours: 1, max: { cents: 1000, hourly: false, strict: false } }],
    ['kolmelle huomenna tunniksi', { start: '8.7. 12:00', hours: 1, people: 3 }],
    ['kahdelle yli 10 euroa', { people: 2, notes: ['Tätä en osannut huomioida: yli 10 euroa.'] }],
    ['liivit kaikille', {}],
    ['haluaisin veneen kahdelle sähkömoottorilla', { people: 2, notes: ['Tätä en osannut huomioida: sähkömoottorilla.'] }],
    ['Moi, me tarvitaan soutuvene huomenna klo 10 kolmelle kiitos!', { start: '8.7. 10:00', people: 3 }],
    ['25 hengelle', { people: 25 }],
    ['höpö höpö', null],
    ['', null],
  ];
  for (const [text, want] of cases) assert.deepEqual(read(text), want, text);
});

test('ehdotus: vain vapaat ja riittävän isot veneet, toive ratkaisee järjestyksen', () => {
  const all = BOATS.map((b, i) => ({
    id: i + 1, name: b.name, lat: b.lat, lng: b.lng, seats: b.seats, condition: b.condition, hourlyCents: b.hourly, dailyCents: b.daily,
    rating: null, status: b.name === 'Särki' ? 'rented' : 'available',
  }) as Boat);
  const first = (plan: object, me = null as null | { lat: number; lng: number }) => rankBoats(all, { ...FIRST_PLAN, ...plan }, me)[0]?.name;
  assert.equal(first({ pref: 'cheap' }), 'Pikku-Masa', 'Särki olisi halvempi mutta on varattu');
  assert.equal(first({ pref: 'cheap', people: 5 }), 'Tuulikki');
  assert.equal(first({ pref: 'best' }), 'Tyyni');
  assert.equal(first({ pref: 'near' }, { lat: 61.4984, lng: 23.696 }), 'Kaisla');
  assert.equal(first({ people: 6 }), undefined);
  const max = (cents: number, more = {}) => ({ max: { cents, hourly: false, strict: false, ...more } });
  assert.equal(first(max(800)), 'Pikku-Masa', '2 h maksaa tasan 8 €');
  assert.equal(first(max(800, { strict: true })), undefined, 'alle 8 € ei löydy');
  assert.equal(first({ pref: 'best', ...max(900, { hourly: true }) }), 'Tyyni');
});

test('lähtöajat: eivät koskaan menneisyydessä', () => {
  for (const h of [0, 6, 12, 16, 17, 20, 23]) {
    const at = new Date(2027, 6, 7, h, 40);
    const [first, ...rest] = startChoices(at);
    assert.equal(first, null);
    assert.ok(rest.every((d) => d! > at), `klo ${h}`);
    assert.equal(new Set(rest.map((d) => d!.getTime())).size, rest.length);
  }
  assert.equal(startWord(null), 'nyt');
});

test('valo: lasku kesken reissun, pimeä jo lähtiessä ja valoisa päivä', () => {
  const trip = (from: string, hours: number) => sunAdvice(new Date(from), new Date(new Date(from).getTime() + hours * 3_600_000));
  assert.match(trip('2027-07-10T21:30+03:00', 2), /^Aurinko laskee klo .*valo/);
  assert.match(trip('2027-07-10T23:30+03:00', 2), /^Aurinko nousee klo .*valo/);
  assert.match(trip('2026-12-24T07:00+02:00', 2), /^Aurinko nousee klo/);
  assert.equal(trip('2027-07-10T12:00+03:00', 2), '');
  assert.equal(trip('2027-07-10T21:30+03:00', 48), '');
});
