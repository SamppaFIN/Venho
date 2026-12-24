import { PILOT } from './sun.ts';

/** Yhden tunnin tuuliennuste. Suunta on asteina se, mistä tuuli puhaltaa. */
export interface WindHour { at: string; ms: number; from: number }

/** Ilmatieteen laitoksen avoin data (CC BY 4.0). */
export function windUrl(now: Date): string {
  const start = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000);
  const query = {
    service: 'WFS', version: '2.0.0', request: 'getFeature', storedquery_id: 'fmi::forecast::harmonie::surface::point::simple',
    latlon: `${PILOT.lat},${PILOT.lng}`, parameters: 'WindSpeedMS,WindDirection', timestep: '60',
    starttime: start.toISOString(), endtime: new Date(start.getTime() + 48 * 3_600_000).toISOString(),
  };
  return `https://opendata.fmi.fi/wfs?${new URLSearchParams(query)}`;
}

export function parseWind(xml: string): WindHour[] {
  const hours = new Map<string, Partial<WindHour>>();
  for (const [, element] of xml.matchAll(/<BsWfs:BsWfsElement\b[^>]*>([\s\S]*?)<\/BsWfs:BsWfsElement>/g)) {
    const read = (tag: string) => new RegExp(`<BsWfs:${tag}>\\s*([^<\\s]+)\\s*<`).exec(element!)?.[1];
    const [at, name, value] = [read('Time'), read('ParameterName'), Number(read('ParameterValue'))];
    if (!at || !name || !Number.isFinite(value)) continue;
    const hour = hours.get(at) ?? {};
    if (name === 'WindSpeedMS') hour.ms = value;
    if (name === 'WindDirection') hour.from = value;
    hours.set(at, hour);
  }
  return [...hours].flatMap(([at, h]) => (h.ms === undefined || h.from === undefined ? [] : [{ at, ms: h.ms, from: h.from }]));
}

export async function fetchWind(now = new Date()): Promise<WindHour[]> {
  const res = await fetch(windUrl(now), { signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`Ilmatieteen laitos vastasi ${res.status}`);
  return parseWind(await res.text());
}

export function windAt(hours: WindHour[], at: Date): WindHour | null {
  let best: WindHour | null = null;
  const gap = (h: WindHour) => Math.abs(new Date(h.at).getTime() - at.getTime());
  for (const h of hours) if (gap(h) <= 90 * 60_000 && (!best || gap(h) < gap(best))) best = h;
  return best;
}

const FROM = ['pohjoisesta', 'koillisesta', 'idästä', 'kaakosta', 'etelästä', 'lounaasta', 'lännestä', 'luoteesta'];
/** Neuvo soutajalle. Rajat ovat Ilmatieteen laitoksen tuuliasteikosta: navakka tuuli alkaa 8 m/s:sta. */
export function windAdvice(w: WindHour, onWater = false): string {
  const ms = Math.round(w.ms);
  if (ms < 2) return 'Lähes tyyntä.';
  const wind = `${ms} m/s ${FROM[Math.round(w.from / 45) % 8]}`;
  if (ms >= 8) return `Navakka tuuli, ${wind}. ${onWater ? 'Pysy lähellä rantaa.' : 'Harkitse toista aikaa.'}`;
  return `Tuuli ${wind}: lähde vastatuuleen, paluu on kevyt.`;
}
