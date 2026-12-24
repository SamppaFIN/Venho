import assert from 'node:assert/strict';
import { test } from 'node:test';
import { distanceM, inPilotArea, onLake, validHome } from '../../shared/geo.ts';
import { totalCents } from '../../shared/pricing.ts';

const at = (h: number) => new Date(Date.UTC(2027, 5, 1) + h * 3_600_000);
const price = { hourlyCents: 800, dailyCents: 3000 };

test('hinta: tunnit, alkava puolituntinen ja päiväkatto', () => {
  assert.equal(totalCents(price, at(0), at(2)), 1600);
  assert.equal(totalCents(price, at(0), at(1.25)), 1200);
  assert.equal(totalCents(price, at(0), at(10)), 3000);
  assert.equal(totalCents(price, at(0), at(26)), 3000 + 1600);
  assert.equal(totalCents(price, at(0), at(48)), 6000);
  assert.equal(totalCents({ hourlyCents: 500, dailyCents: null }, at(0), at(30)), 15000);
});

test('hinta: pidempi vuokra ei ole koskaan lyhyempää halvempi', () => {
  for (const p of [price, { hourlyCents: 100, dailyCents: 5000 }, { hourlyCents: 700, dailyCents: null }]) {
    let previous = 0;
    for (let h = 1; h <= 14 * 24; h += 0.5) {
      const cents = totalCents(p, at(0), at(h));
      assert.ok(cents >= previous, `${h} h`);
      previous = cents;
    }
  }
});

test('pilottialue: Pyhäjärven rannat kuuluvat, Näsijärvi ja Helsinki eivät', () => {
  assert.ok(inPilotArea({ lat: 61.4896, lng: 23.7532 }), 'Eteläpuisto');
  assert.ok(inPilotArea({ lat: 61.4745, lng: 23.6806 }), 'Loukonlahti');
  assert.ok(!inPilotArea({ lat: 61.53, lng: 23.75 }), 'Näsijärvi');
  assert.ok(!inPilotArea({ lat: 60.17, lng: 24.94 }), 'Helsinki');
});

test('järvi: saaret eivät ole vettä', () => {
  assert.ok(onLake({ lat: 61.483, lng: 23.66 }));
  assert.ok(!onLake({ lat: 61.4857, lng: 23.6914 }), 'Viikinsaari');
});

test('kotiranta: ranta käy, keskellä järveä ei', () => {
  assert.ok(validHome({ lat: 61.4896, lng: 23.7532 }), 'Eteläpuisto');
  assert.ok(validHome({ lat: 61.4844, lng: 23.699 }), 'Viikinsaaren ranta');
  assert.ok(!validHome({ lat: 61.483, lng: 23.66 }), 'järvenselkä');
});

test('etäisyys metreinä', () => {
  const d = distanceM({ lat: 61.48, lng: 23.7 }, { lat: 61.49, lng: 23.7 });
  assert.ok(Math.abs(d - 1112) < 2, String(d));
});
