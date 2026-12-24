import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BOATS } from '../../shared/demoData.ts';
import { distanceM, inPilotArea, onLake, openWater, validHome } from '../../shared/geo.ts';
import { totalCents } from '../../shared/pricing.ts';
import { lightAt, nextSunrise, nextSunset, sunUp } from '../../shared/sun.ts';
import { reachM, returnMinutes, suggestLoop } from '../../shared/trip.ts';
import { parseWind, windAdvice, windAt } from '../../shared/wind.ts';

const SUNSETS = [['2027-06-21', '2027-06-21T20:11:06Z'], ['2027-07-10', '2027-07-10T19:56:10Z'], ['2027-09-15', '2027-09-15T16:48:40Z'], ['2026-12-24', '2026-12-24T13:05:03Z']] as const;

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

test('aurinko: Tampereen auringonlaskut kahden minuutin tarkkuudella', () => {
  // Vertailuajat Python-kirjastosta astral 3.2.
  for (const [day, sunset] of SUNSETS) {
    const got = nextSunset(new Date(`${day}T09:00:00Z`))!;
    assert.ok(Math.abs(got.getTime() - new Date(sunset).getTime()) <= 120_000, `${day}: ${got.toISOString()}`);
  }
  const night = new Date('2027-07-10T20:30Z');
  assert.equal(sunUp(night), false);
  assert.ok(Math.abs(nextSunrise(night)!.getTime() - Date.parse('2027-07-11T01:05:29Z')) <= 120_000, nextSunrise(night)!.toISOString());
  assert.deepEqual(['2027-07-10T09:00Z', '2027-07-10T19:30Z', '2027-07-10T21:30Z', '2026-12-24T10:15Z'].map((t) => lightAt(new Date(t))), ['day', 'dusk', 'night', 'day']);
});

test('tuuli: ennusteen luku ja soutajan neuvo', () => {
  const element = (time: string, name: string, value: string) =>
    `<wfs:member><BsWfs:BsWfsElement gml:id="x"><BsWfs:Location/><BsWfs:Time>${time}</BsWfs:Time><BsWfs:ParameterName>${name}</BsWfs:ParameterName><BsWfs:ParameterValue>${value}</BsWfs:ParameterValue></BsWfs:BsWfsElement></wfs:member>`;
  const hours = parseWind(element('2027-07-10T12:00:00Z', 'WindSpeedMS', '3.4') + element('2027-07-10T12:00:00Z', 'WindDirection', '225.0')
    + element('2027-07-10T13:00:00Z', 'WindSpeedMS', 'NaN') + element('2027-07-10T13:00:00Z', 'WindDirection', '225.0'));
  assert.deepEqual(hours, [{ at: '2027-07-10T12:00:00Z', ms: 3.4, from: 225 }]);
  assert.equal(windAt(hours, new Date('2027-07-10T13:10Z'))?.ms, 3.4);
  assert.equal(windAt(hours, new Date('2027-07-10T14:00Z')), null, 'liian vanha ennuste ei kelpaa');
  assert.match(windAdvice(hours[0]!), /3 m\/s lounaasta: lähde vastatuuleen/);
  assert.match(windAdvice({ at: '', ms: 9, from: 350 }), /Navakka tuuli, 9 m\/s pohjoisesta/);
  assert.equal(parseWind('<ExceptionReport/>').length, 0);
});

test('reittiehdotus: pysyy vedessä ja alueella, alkaa ja päättyy kotirantaan', () => {
  let found = 0;
  for (const b of BOATS) for (const [hours, wind] of [[1, null], [2, 225], [4, 45]] as const) {
    const loop = suggestLoop(b, b.radius, hours, wind);
    if (!loop) continue;
    found++;
    assert.ok(loop.points.every((p) => distanceM(p, b) <= b.radius), b.name);
    assert.ok(loop.points.slice(1).every((p, i) => openWater(loop.points[i]!, p)), b.name);
    assert.deepEqual([loop.points[0], loop.points.at(-1)], [b, b]);
    assert.ok(returnMinutes(loop.meters) <= hours * 60, `${b.name} ehtii ajoissa`);
  }
  assert.ok(found >= 24, `reitti löytyi ${found} kertaa`);
  assert.ok(Math.abs(returnMinutes(reachM(30)) - 30) < 1e-9);
});
