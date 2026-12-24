import { distanceM, onLake, type LatLng } from '../../../shared/geo.ts';
import { many, pool } from '../db.ts';
import { ingestTelemetry } from './service.ts';

/**
 * Leikkii oikeaa lukkoa demotilassa. Käyttää samaa ingestTelemetry-polkua kuin laiterajapinta,
 * joten hälytykset ja lukon tilat toimivat kuten oikealla laitteella. Veneet kulkevat nopeutetusti.
 */
export type SimGoal = 'lake' | 'home' | 'outside';
interface Sim { pos: LatLng; goal: SimGoal; target: LatLng | null; reportedAt: number }

const sims = new Map<number, Sim>();
const TICK_MS = 1000;
/** Vene ylittää sovitun alueen säteen näin monessa askeleessa, joten demossa ei tarvitse odotella. */
const STEPS_PER_RADIUS = 25;
const IDLE_REPORT_MS = 60_000;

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

export function setGoal(lockId: number, goal: SimGoal): void {
  const sim = sims.get(lockId);
  if (sim) Object.assign(sim, { goal, target: null });
}

async function tick(): Promise<void> {
  const rows = await many(
    pool,
    `select l.id, l.lat, l.lng, l.battery, l.desired_state, l.reported_state, b.home_lat, b.home_lng, b.radius_m,
       exists (select 1 from bookings k where k.boat_id = b.id and k.status = 'active') as active
     from locks l join boats b on b.id = l.boat_id where l.simulated`,
  );
  await Promise.all(rows.map(async (r) => {
    const home = { lat: r.home_lat, lng: r.home_lng };
    const sim = sims.get(r.id) ?? { pos: r.lat === null ? home : { lat: r.lat, lng: r.lng }, goal: 'lake' as SimGoal, target: null, reportedAt: 0 };
    sims.set(r.id, sim);

    if (r.active && r.reported_state === 'unlocked' && r.desired_state === 'unlocked') {
      sim.target ??= pickTarget(sim.pos, home, r.radius_m, sim.goal);
      const step = r.radius_m / STEPS_PER_RADIUS;
      const left = distanceM(sim.pos, sim.target);
      if (left <= step) {
        sim.pos = sim.target;
        if (sim.goal === 'lake') sim.target = null;
      } else {
        const f = step / left;
        sim.pos = { lat: sim.pos.lat + (sim.target.lat - sim.pos.lat) * f, lng: sim.pos.lng + (sim.target.lng - sim.pos.lng) * f };
      }
    } else if (!r.active) {
      sim.goal = 'lake';
      sim.target = null;
    }
    if (!r.active && r.desired_state === r.reported_state && Date.now() - sim.reportedAt < IDLE_REPORT_MS) return;
    sim.reportedAt = Date.now();
    await ingestTelemetry(r.id, { state: r.desired_state, battery: r.battery ?? 90, fix: { ...sim.pos, accuracyM: 5 } });
  }));
}

export function startSimulator(): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout;
  const loop = async () => {
    await tick().catch((err) => console.error('Simulaattori:', err));
    if (!stopped) timer = setTimeout(loop, TICK_MS);
  };
  timer = setTimeout(loop, 0);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
