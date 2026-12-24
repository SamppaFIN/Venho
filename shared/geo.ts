import pilot from './pilot.json' with { type: 'json' };

export interface LatLng { lat: number; lng: number }

const RAD = Math.PI / 180;

export function distanceM(a: LatLng, b: LatLng): number {
  const dLat = (b.lat - a.lat) * RAD;
  const dLng = (b.lng - a.lng) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

/** GeoJSON-monikulmio: ensimmäinen rengas on ulkoreuna, loput reikiä (saaria). */
function inPolygon(p: LatLng, rings: number[][][]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i] as [number, number];
      const [xj, yj] = ring[j] as [number, number];
      if (yi > p.lat !== yj > p.lat && p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** Pilottialue: Pyhäjärven pohjoisosa ja noin 250 metrin rantavyöhyke. */
export const inPilotArea = (p: LatLng) => inPolygon(p, pilot.area.coordinates as number[][][]);

/** Etäisyys lähimpään rantaviivaan (järven reuna tai saaren ranta) metreinä. */
function shoreDistanceM(p: LatLng): number {
  const kx = 111_195 * Math.cos(p.lat * RAD);
  let best = Infinity;
  for (const ring of (pilot.lake.coordinates as number[][][][]).flat()) {
    for (let i = 1; i < ring.length; i++) {
      const [ax, ay] = [(ring[i - 1]![0]! - p.lng) * kx, (ring[i - 1]![1]! - p.lat) * 111_195];
      const [bx, by] = [(ring[i]![0]! - p.lng) * kx, (ring[i]![1]! - p.lat) * 111_195];
      const [dx, dy] = [bx - ax, by - ay];
      const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
  }
  return best;
}

/** Veneen kotirannan pitää olla pilottialueella ja rannan tuntumassa, ei keskellä järveä. */
export const validHome = (p: LatLng) => inPilotArea(p) && shoreDistanceM(p) <= 250;

export const onLake = (p: LatLng) =>
  (pilot.lake.coordinates as number[][][][]).some((polygon) => inPolygon(p, polygon));

/** Piste annetussa suunnassa (radiaaneina pohjoisesta myötäpäivään). */
export const offset = (p: LatLng, meters: number, bearing: number): LatLng => ({
  lat: p.lat + (meters * Math.cos(bearing)) / 111_320,
  lng: p.lng + (meters * Math.sin(bearing)) / (111_320 * Math.cos((p.lat * Math.PI) / 180)),
});

/** Kulkeeko suora linja koko matkan vedessä. */
export function openWater(a: LatLng, b: LatLng): boolean {
  const steps = Math.max(1, Math.ceil(distanceM(a, b) / 20));
  // Alku saa olla rannassa: laiturissa oleva vene ei aina ole tarkalleen vesialueella.
  for (let i = 2; i <= steps; i++) {
    if (!onLake({ lat: a.lat + ((b.lat - a.lat) * i) / steps, lng: a.lng + ((b.lng - a.lng) * i) / steps })) return false;
  }
  return true;
}
