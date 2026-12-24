import { distanceM, offset, openWater, type LatLng } from './geo.ts';

/** Rauhallinen soutunopeus 3,5 km/h. Paluureitti on harvoin suora, joten matkaan lisätään 15 %. */
export const PACE = 3500 / 60;
export const returnMinutes = (meters: number) => (meters * 1.15) / PACE;
/** Näin kauas ehtii soutaa niin, että on vielä ajoissa kotirannassa. */
export const reachM = (minutesLeft: number) => Math.max(0, (minutesLeft * PACE) / 1.15);

/**
 * Ehdottaa kolmion muotoista lenkkiä avovettä pitkin, ensin vastatuuleen.
 * Palauttaa null, jos rannasta ei pääse suoraan ulapalle.
 */
export function suggestLoop(home: LatLng, radiusM: number, hours: number, windFrom: number | null): { points: LatLng[]; meters: number } | null {
  const wanted = Math.min(hours, 4) * 60 * PACE * 0.55;
  let best: { points: LatLng[]; meters: number; score: number } | null = null;
  for (const scale of [1, 0.75, 0.5, 0.3]) {
    if (best) break;
    const leg = Math.min((wanted * scale) / 2.5, radiusM * 0.85);
    for (let bearing = 0; bearing < 360; bearing += 15) {
      const a = offset(home, leg, (bearing * Math.PI) / 180);
      const b = offset(home, leg, ((bearing + 30) * Math.PI) / 180);
      if (!openWater(home, a) || !openWater(a, b) || !openWater(b, home)) continue;
      const off = windFrom === null ? 0 : (1 - Math.cos(((bearing + 15 - windFrom) * Math.PI) / 180)) / 2;
      const score = scale - 0.5 * off;
      if (best && score <= best.score) continue;
      // Tuuli ratkaisee kiertosuunnan: ensin se kulma, joka on enemmän vastatuuleen.
      const flip = windFrom !== null && Math.cos(((bearing + 30 - windFrom) * Math.PI) / 180) > Math.cos(((bearing - windFrom) * Math.PI) / 180);
      const points = flip ? [home, b, a, home] : [home, a, b, home];
      best = { points, score, meters: 2 * leg + distanceM(a, b) };
    }
  }
  return best && { points: best.points, meters: best.meters };
}
