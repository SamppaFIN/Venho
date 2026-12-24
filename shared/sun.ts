import type { LatLng } from './geo.ts';

const RAD = Math.PI / 180;
export const PILOT: LatLng = { lat: 61.48, lng: 23.7 };

/** Auringon keskipisteen korkeus horisontista asteina (tarkkuus noin 0,01°). */
export function sunAltitude(at: Date, p: LatLng = PILOT): number {
  const d = at.getTime() / 86_400_000 - 10957.5;
  const g = (357.529 + 0.98560028 * d) * RAD;
  const l = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const tilt = 23.439 * RAD;
  const declination = Math.asin(Math.sin(tilt) * Math.sin(l));
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(l), Math.cos(l));
  const hour = (280.46062 + 360.98564737 * d + p.lng) * RAD - ascension;
  return Math.asin(Math.sin(p.lat * RAD) * Math.sin(declination) + Math.cos(p.lat * RAD) * Math.cos(declination) * Math.cos(hour)) / RAD;
}

export const sunUp = (at: Date, p: LatLng = PILOT): boolean => sunAltitude(at, p) > -0.833;

/** Seuraava auringonlasku tai -nousu vuorokauden sisällä. */
function nextChange(from: Date, rising: boolean, p: LatLng): Date | null {
  const up = (t: number) => sunUp(new Date(t), p);
  for (let t = from.getTime(), end = t + 86_400_000; t < end; t += 60_000) if (up(t) !== rising && up(t + 60_000) === rising) return new Date(t + 60_000);
  return null;
}
export const nextSunset = (from: Date, p: LatLng = PILOT): Date | null => nextChange(from, false, p);
export const nextSunrise = (from: Date, p: LatLng = PILOT): Date | null => nextChange(from, true, p);

export type Light = 'day' | 'dusk' | 'night';
export function lightAt(at: Date): Light {
  const altitude = sunAltitude(at);
  return altitude >= 3 ? 'day' : altitude >= -2 ? 'dusk' : 'night';
}
