import { distanceM, offset, onLake, openWater, type LatLng } from './geo.ts';

/** Simuloidun veneen liike. Sama palvelimen demotilassa ja selaindemossa. */
export type SimGoal = 'lake' | 'home' | 'outside';
export interface SimBoat { pos: LatLng; goal: SimGoal; target: LatLng | null }

export const TICK_MS = 1000;
/** Vene ylittää sovitun alueen säteen näin monessa askeleessa, joten demossa ei tarvitse odotella. */
const STEPS_PER_RADIUS = 25;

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
