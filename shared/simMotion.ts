import { distanceM, onLake, type LatLng } from './geo.ts';

/** Simuloidun veneen liike. Sama palvelimen demotilassa ja selaindemossa. */
export type SimGoal = 'lake' | 'home' | 'outside';
export interface SimBoat { pos: LatLng; goal: SimGoal; target: LatLng | null }

export const TICK_MS = 1000;
/** Vene ylittää sovitun alueen säteen näin monessa askeleessa, joten demossa ei tarvitse odotella. */
const STEPS_PER_RADIUS = 25;

const offset = (p: LatLng, meters: number, bearing: number): LatLng => ({
  lat: p.lat + (meters * Math.cos(bearing)) / 111_320,
  lng: p.lng + (meters * Math.sin(bearing)) / (111_320 * Math.cos((p.lat * Math.PI) / 180)),
});

function openWater(a: LatLng, b: LatLng): boolean {
  const steps = Math.max(1, Math.ceil(distanceM(a, b) / 20));
  // Alku saa olla rannassa: laiturissa oleva vene ei aina ole tarkalleen vesialueella.
  for (let i = 2; i <= steps; i++) {
    if (!onLake({ lat: a.lat + ((b.lat - a.lat) * i) / steps, lng: a.lng + ((b.lng - a.lng) * i) / steps })) return false;
  }
  return true;
}

function pickTarget(pos: LatLng, home: LatLng, radiusM: number, goal: SimGoal): LatLng {
  if (goal === 'home') return home;
  const [min, max] = goal === 'outside' ? [1.1, 1.25] : [0.15, 0.6];
  let fallback = offset(home, radiusM * min, 0);
  for (let i = 0; i < 300; i++) {
    const p = offset(home, radiusM * (min + Math.random() * (max - min)), Math.random() * 2 * Math.PI);
    if (!onLake(p)) continue;
    if (openWater(pos, p) && (goal === 'outside' || openWater(p, home))) return p;
    if (goal === 'outside') fallback = p;
  }
  return goal === 'outside' ? fallback : home;
}

/** Siirtää venettä yhden askeleen kohti sen päämäärää. */
export function stepBoat(sim: SimBoat, home: LatLng, radiusM: number): void {
  sim.target ??= pickTarget(sim.pos, home, radiusM, sim.goal);
  const step = radiusM / STEPS_PER_RADIUS;
  const left = distanceM(sim.pos, sim.target);
  if (left <= step) {
    sim.pos = sim.target;
    if (sim.goal === 'lake') sim.target = null;
    return;
  }
  const f = step / left;
  sim.pos = { lat: sim.pos.lat + (sim.target.lat - sim.pos.lat) * f, lng: sim.pos.lng + (sim.target.lng - sim.pos.lng) * f };
}
