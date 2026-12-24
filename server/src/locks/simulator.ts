import { stepBoat, TICK_MS, type SimBoat, type SimGoal } from '../../../shared/simMotion.ts';
import { many, pool } from '../db.ts';
import { ingestTelemetry } from './service.ts';

/**
 * Leikkii oikeaa lukkoa demotilassa. Käyttää samaa ingestTelemetry-polkua kuin laiterajapinta,
 * joten hälytykset ja lukon tilat toimivat kuten oikealla laitteella. Veneet kulkevat nopeutetusti.
 */
interface Sim extends SimBoat { reportedAt: number }

const sims = new Map<number, Sim>();
const IDLE_REPORT_MS = 60_000;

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
      stepBoat(sim, home, r.radius_m);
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
