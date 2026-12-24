import { fetchWind, type WindHour } from '../../shared/wind.ts';

const FRESH_MS = 20 * 60_000;
const RETRY_MS = 2 * 60_000;
let hours: WindHour[] = [];
let nextFetch = 0;
let pending: Promise<void> | null = null;

/** Kaikki käyttäjät jakavat saman haun. Jos ennustetta ei saada, näytetään edellinen tai ei mitään. */
export async function currentWind(): Promise<WindHour[]> {
  if (Date.now() >= nextFetch) {
    pending ??= fetchWind().then(
      (got) => { hours = got; nextFetch = Date.now() + FRESH_MS; },
      (err) => { console.warn('Tuuliennustetta ei saatu:', err instanceof Error ? err.message : err); nextFetch = Date.now() + RETRY_MS; },
    ).finally(() => { pending = null; });
    await pending;
  }
  return hours;
}
