import { distanceM, type LatLng } from '../../shared/geo.ts';
import { totalCents } from '../../shared/pricing.ts';
import { nextSunrise, nextSunset, sunUp } from '../../shared/sun.ts';
import type { Boat } from './api.ts';
import { day, euros, time } from './format.ts';

export type Pref = '' | 'cheap' | 'best' | 'near';
/** Hintaraja koko reissulle tai tunnille. Tiukka tarkoittaa "alle", muuten "enintään". */
export interface Limit { cents: number; hourly: boolean; strict: boolean }
/** Reissu, jota käyttäjä suunnittelee. Tyhjä lähtöaika tarkoittaa "nyt". */
export interface Plan { start: Date | null; hours: number; people: number; pref: Pref; max: Limit | null; boatId: number | null }
export const FIRST_PLAN: Plan = { start: null, hours: 2, people: 2, pref: '', max: null, boatId: null };
export const LIMITS = [1000, 2000, 3000, 5000];

export const PREFS: Record<Pref, string> = { '': 'Sopivin', cheap: 'Halvin', best: 'Paras kunto', near: 'Lähin' };
export const HOURS = [1, 2, 3, 4, 6, 8, 24, 48, 72, 168];
export const MAX_PEOPLE = 6;

// ---- Suunnitelma sanoina ----
const FOR = ['', 'yhdelle', 'kahdelle', 'kolmelle', 'neljälle', 'viidelle', 'kuudelle'];
const LONG: Record<number, string> = {
  1: 'tunniksi', 2: 'kahdeksi tunniksi', 3: 'kolmeksi tunniksi', 4: 'neljäksi tunniksi', 6: 'kuudeksi tunniksi', 8: 'kahdeksaksi tunniksi',
  24: 'vuorokaudeksi', 48: 'kahdeksi vuorokaudeksi', 72: 'kolmeksi vuorokaudeksi', 168: 'viikoksi',
};
export const peopleWord = (n: number) => FOR[n] ?? `${n} hengelle`;
export const hoursWord = (h: number) => LONG[h] ?? `${h} tunniksi`;
export const limitWord = (m: Limit) => `${m.strict ? 'alle' : 'enintään'} ${euros(m.cents)}${m.hourly ? ' tunnilta' : ''}`;
export function startWord(start: Date | null): string {
  if (!start) return 'nyt';
  const min = start.getMinutes();
  const clock = `klo ${start.getHours()}${min ? `.${String(min).padStart(2, '0')}` : ''}`;
  const d = day(start);
  return d === 'tänään' ? clock : `${d} ${clock}`;
}

/** Mitä valosta pitää tietää ennen lähtöä. Usean päivän reissulla ei mitään. */
export function sunAdvice(from: Date, to: Date): string {
  if (to.getTime() - from.getTime() >= 86_400_000) return '';
  if (!sunUp(from)) { const rise = nextSunrise(from); return rise ? `Aurinko nousee klo ${time(rise)}, ota valo.` : 'Ota valo mukaan.'; }
  const set = nextSunset(from);
  return set && set < to ? `Aurinko laskee klo ${time(set)}, ota valo.` : '';
}

/** Valmiit lähtöajat: tämän päivän järkevät tunnit ja huominen. */
export function startChoices(now: Date): (Date | null)[] {
  const at = (days: number, h: number) => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(h, 0, 0, 0); return d; };
  const next = now.getHours() + 2;
  const today = [...new Set([next, 18])].filter((h) => h >= next && h >= 7 && h <= 21).sort((a, b) => a - b);
  return [null, ...today.map((h) => at(0, h)), at(1, 9), at(1, 12), at(1, 18)];
}

// ---- Paras vene suunnitelmaan ----
export function withinLimit(b: Boat, { start, hours, max }: Pick<Plan, 'start' | 'hours' | 'max'>): boolean {
  if (!max) return true;
  const from = start ?? new Date();
  const cents = max.hourly ? b.hourlyCents : totalCents(b, from, new Date(from.getTime() + hours * 3_600_000));
  return max.strict ? cents < max.cents : cents <= max.cents;
}
export function rankBoats(boats: Boat[], plan: Plan, me: LatLng | null): Boat[] {
  const from = plan.start ?? new Date();
  const cents = (b: Boat) => totalCents(b, from, new Date(from.getTime() + plan.hours * 3_600_000));
  const rank: Record<Pref, (b: Boat) => number> = {
    '': (b) => cents(b) / 400 + (b.seats - plan.people) * 0.8 + (5 - b.condition) * 1.6 - (b.rating ?? 3.5) + (me ? distanceM(me, b) / 700 : 0),
    cheap: (b) => cents(b) * 10 - b.condition,
    best: (b) => -b.condition * 1e6 + cents(b),
    near: (b) => (me ? distanceM(me, b) : 0),
  };
  return boats.filter((b) => b.status === 'available' && b.seats >= plan.people && withinLimit(b, plan)).sort((a, b) => rank[plan.pref](a) - rank[plan.pref](b));
}

// ---- Vapaan tekstin tulkinta säännöillä. Teksti ei lähde laitteesta. ----
const W = '[a-zåäö]*';
const NUM = `(\\d+|yksi|yhde${W}|kaksi|kahde${W}|pari${W}|kolm${W}|nelj${W}|viisi|viide${W}|kuusi|kuude${W})`;
const PEOPLE = `(?:henke|henki|heng|hlö|ihmi|aikui|laps|last|kaver|ystäv)${W}`;
const DAYS = ['su', 'ma', 'ti', 'ke', 'to', 'pe', 'la'];
const DAY_WORD = /\s(sunnuntai|maanantai|tiistai|keskiviikko|keskiviiko|torstai|perjantai|lauantai|viikonlop)[a-zåäö]*/;
function num(w: string): number {
  if (/^\d/.test(w)) return Number(w);
  return ['yksi|yhd', 'kaksi|kahd|pari', 'kolm', 'nelj', 'viisi|viid', 'kuusi|kuud'].findIndex((re) => new RegExp(`^(${re})`).test(w)) + 1;
}

/** Nimen tai paikan alku, joka säilyy taivutuksessa: "Hatanpään" → "hatanpä". */
const stems = (b: { name: string; place: string }) => `${b.name} ${b.place}`.toLowerCase().split(/[^a-zåäö-]+/)
  .filter((w) => w.length > 3 && !/^ven[eh]/.test(w)).map((w) => w.slice(0, Math.max(4, w.length - 2)));

/** Sanat, joista ei tarvitse huomauttaa, vaikka ne eivät vaikuta ehdotukseen. */
const FILLER = /^(ja|tai|sekä|että|jos|kun|niin|noin|vain|vaan|vielä|ehkä|vaikka|kiitos|moi|hei|on|olisi|ois|ollaan|olemme|olen|mu[nl].*|minu.*|minä|mä|me|meit?[äi].*|meidän|meille|halu.*|tarvi.*|tarvits.*|pitäi.*|vois.*|sais.*|jo[kt]a?[iu]n?.*|sopiv.*|ven[eh].*|soutu.*|soute.*|souta.*|läht.*|lähd.*|reissu.*|retk.*|ajelu.*|vesill.*|järve.*|vuokra.*|vara[at].*|klo|kello|viimeistään|aikaan|asti|alkaen|muk(aan|ana)|mielellään|kanssa|kunto.*|vuoro.*)$/;

/** notes: mitä toiveesta jäi huomiotta. */
export interface Understood { plan: Partial<Plan>; words: string[]; notes: string[] }
/** Palauttaa 'past', jos toivottu aika on jo mennyt, ja null, jos tekstistä ei saa mitään irti. */
export function understand(text: string, boats: { id: number; name: string; place: string }[], now = new Date()): Understood | 'past' | null {
  let s = ` ${text.toLowerCase().replace(/(?<!\d),|,(?!\d)|[;!?]/g, ' ').replace(/\.(?!\d)/g, ' ')} `;
  const plan: Partial<Plan> = {};
  const words: string[] = [];
  const notes: string[] = [];
  // Poistetun kohdan tilalle jää merkki, jotta sen eri puolilla olevat sanat eivät yhdisty ("kolmelle huomenna tunniksi").
  const eat = (re: RegExp) => {
    const m = re.exec(s);
    if (m) s = `${s.slice(0, m.index)} · ${s.slice(m.index + m[0].length)}`;
    return m;
  };

  const boat = boats.find((b) => stems(b).some((stem) => s.includes(` ${stem}`)));
  if (boat) for (const stem of stems(boat)) eat(new RegExp(` ${stem}${W}`));

  if (/\s(?:eilen|eili[a-zåäö]*|toissapäiv[a-zåäö]*|viime)(?=\s)/.test(s)) return 'past';
  const price = eat(new RegExp(`\\s(?:(alle|alta|max|maks${W}|enintään|korkeintaan|yli|vähintään)\\s+)?(?:(\\d+(?:[.,]\\d+)?)\\s*(?:€|e(?=\\s)|eur${W})|(kymp${W})|(?:(kymmene${W})|${NUM})\\s+eur${W})(\\s*/\\s*(?:h|t|tunti)|\\s+tun(?:ti|nilta|nissa))?(?=\\s)`));
  const children = /\s(?:laps|last)/.test(s);
  const vests = eat(new RegExp(`\\s[a-zåäö]*liiv${W}(?:\\s+(?:kaikille|lapsille|lapselle))?`));

  let days: number | null = null;
  let today = false;
  if (eat(new RegExp(`\\sylihuomen${W}`))) days = 2;
  else if (eat(new RegExp(`\\shuomen${W}`))) days = 1;
  else if (eat(/\stänään/)) { days = 0; today = true; }
  else {
    const m = eat(DAY_WORD);
    if (m) days = ((m[1]!.startsWith('viikonlop') ? 6 : DAYS.indexOf(m[1]!.slice(0, 2))) - now.getDay() + 7) % 7;
  }
  let minutes: number | null = null;
  const clock = eat(/\s(?:klo|kello)\s*(\d{1,2})(?:[.:](\d\d))?(?=\s)/) ?? eat(/\s(\d{1,2})[.:](\d\d)(?=\s)/);
  if (clock && Number(clock[1]) < 24 && Number(clock[2] ?? 0) < 60) minutes = Number(clock[1]) * 60 + Number(clock[2] ?? 0);
  const part = eat(/\s(aamu|iltapäiv|päiväl|puoliltapäiv|keskipäiv|illal|ilta|illaks)[a-zåäö]*/)?.[1];
  if (minutes === null && part) minutes = part === 'aamu' ? 540 : part === 'iltapäiv' ? 900 : part.startsWith('il') ? 1080 : 720;
  if (minutes !== null || (days !== null && days > 0)) {
    const d = new Date(now);
    d.setDate(d.getDate() + (days ?? 0));
    d.setHours(0, minutes ?? 720, 0, 0);
    if (d < now) d.setDate(d.getDate() + (days === null ? 1 : 7));
    // "Tänään klo 9" illalla on jo mennyt: ei arvata uutta päivää.
    if (today && d.getTime() - now.getTime() > 86_400_000) return 'past';
    plan.start = d;
    words.push(startWord(d));
  } else if (eat(/\s(nyt|heti)(?=\s)/) || today) {
    plan.start = null;
    words.push('nyt');
  }

  const long = eat(new RegExp(`\\s${NUM}\\s*(?:vrk|vuorokau${W}|vuorokaut${W}|päiväks${W}|päivää)(?=\\s)`));
  const hours = !long && (eat(new RegExp(`\\s${NUM}\\s*(?:h|t|tun[nt]${W})(?=\\s)`)) ?? null);
  if (long) plan.hours = num(long[1]!) * 24;
  else if (hours) plan.hours = num(hours[1]!);
  else if (eat(new RegExp(`\\sviikoksi`))) plan.hours = 168;
  else if (eat(new RegExp(`\\s(?:vuorokaudeks${W}|päiväks${W}|yöks${W})`))) plan.hours = 24;
  else if (eat(new RegExp(`\\spuoleksitoista\\s+tun${W}|\\spuolitoista\\s+tun${W}`))) plan.hours = 2;
  else if (eat(new RegExp(`\\stun[nt]i${W}`))) plan.hours = 1;
  if (plan.hours) {
    plan.hours = Math.min(plan.hours, 336);
    // Seuraava valmis kesto, jotta varattu aika ei ainakaan lopu kesken.
    plan.hours = HOURS.find((h) => h >= plan.hours!) ?? 168;
    words.push(hoursWord(plan.hours));
  }

  let people = 0;
  for (let m; (m = eat(new RegExp(`\\s${NUM}\\s+${PEOPLE}|\\s(\\d+)(?:hlö|hengelle)`)));) people += num((m[1] ?? m[2])!);
  if (eat(new RegExp(`\\sperhe${W}`)) && !people) people = 4;
  if (eat(new RegExp(`\\syksin${W}`)) && !people) people = 1;
  if (eat(/\s(?:kaksin|kahdestaan|kahdelleen)(?=\s)/) && !people) people = 2;
  if (!people) { const m = eat(new RegExp(`\\s${NUM}(?=\\s)`)); if (m) people = num(m[1]!); }
  if (people) {
    plan.people = Math.max(1, people);
    words.push(peopleWord(plan.people));
  }

  const pref = ([['cheap', 'hal[pv]|edulli'], ['best', 'paras|parha|parem|hyvä|hieno|siisti'], ['near', 'lähi[nm]|lähe[li]']] as const).find(([, re]) => eat(new RegExp(`\\s(?:${re})${W}`)));
  if (pref) { plan.pref = pref[0]; words.push(PREFS[pref[0]].toLowerCase()); }
  if (price && /^(yli|väh)/.test(price[1] ?? '')) notes.push(`Tätä en osannut huomioida: ${price[0].trim()}.`);
  else if (price) {
    const amount = price[2] ? Number(price[2].replace(',', '.')) : price[3] || price[4] ? 10 : num(price[5]!);
    plan.max = { cents: Math.round(amount * 100), hourly: !!price[6], strict: /^al/.test(price[1] ?? '') };
    words.push(limitWord(plan.max));
  }
  if (vests) { words.push('liivit'); if (children) notes.push('Lasten liivien koot kannattaa varmistaa omistajalta.'); }
  if (boat) { plan.boatId = boat.id; words.push(boat.name); }
  if (!words.length) return null;
  const rest = s.split(/\s+/).filter((w) => w && w !== '·' && !FILLER.test(w));
  if (rest.length) notes.push(`Tätä en osannut huomioida: ${rest.join(' ')}.`);
  return { plan, words, notes };
}
