import { BOATS, OWNER, PAYMENT_INFO, PEOPLE, RENTER } from '../../../shared/demoData.ts';
import { distanceM, validHome, type LatLng } from '../../../shared/geo.ts';
import { HOUR, MAX_BOOKING_DAYS, totalCents } from '../../../shared/pricing.ts';
import { MOVED_RADIUS_M, RETURN_RADIUS_M } from '../../../shared/rules.ts';
import { stepBoat, TICK_MS, type SimBoat, type SimGoal } from '../../../shared/simMotion.ts';
import { fetchWind } from '../../../shared/wind.ts';
import type { AlertKind, Boat, BoatInput, Booking, LockState, MyBoat, User } from '../api.ts';

/**
 * Palvelimen korvike GitHub Pages -demolle, jossa ei ole palvelinta eikä tietokantaa.
 * Toteuttaa samat pyynnöt kuin server/src/routes. Tiedot ovat vain tässä välilehdessä (sessionStorage).
 */
interface DLock { serial: string; state: LockState; desired: LockState; battery: number; pos: LatLng; seenAt: number }
interface DBoat extends BoatInput { id: number; ownerId: number; photoIds: number[]; ordered: boolean; code: string; lock: DLock | null }
interface DBooking { id: number; boatId: number; renterId: number; from: number; to: number; cents: number; status: Booking['status']; returnedAt: number | null; track: LatLng[] }
interface DAlert { id: number; boatId: number; bookingId: number | null; kind: AlertKind; at: number }
interface DReview { id: number; bookingId: number; boatId: number; author: string; rating: number; condition: number; comment: string; at: number }
interface State {
  nextId: number; userId: number | null; savedAt: number;
  boats: DBoat[]; bookings: DBooking[]; alerts: DAlert[]; reviews: DReview[]; photos: [number, string][];
}

export class DemoError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
const fail = (status: number, message: string): never => { throw new DemoError(status, message); };

/** Numero kasvaa, kun demoveneet muuttuvat, jotta vanha välilehti ei jää vanhoihin tietoihin. */
const KEY = 'venho-demo-2';
const store = typeof sessionStorage === 'undefined' ? null : sessionStorage;
const iso = (t: number) => new Date(t).toISOString();
const firstName = (id: number) => PEOPLE[id - 1]![1].split(' ')[0]!;
const home = (b: DBoat): LatLng => ({ lat: b.homeLat, lng: b.homeLng });
const newLock = (serial: string, pos: LatLng, battery: number): DLock => ({ serial, state: 'locked', desired: 'locked', battery, pos, seenAt: Date.now() });

function seed(): State {
  const now = Date.now();
  const s: State = { nextId: 1000, userId: null, savedAt: now, boats: [], bookings: [], alerts: [], reviews: [], photos: [] };
  for (const [i, b] of BOATS.entries()) {
    const id = i + 1;
    s.boats.push({
      id, ownerId: b.owner + 1, name: b.name, place: b.place, description: b.text, seats: b.seats, lengthCm: b.length, lifeJackets: b.jackets,
      condition: b.condition, conditionNote: b.note, hourlyCents: b.hourly, dailyCents: b.daily, paymentInfo: PAYMENT_INFO,
      homeLat: b.lat, homeLng: b.lng, radiusM: b.radius, listed: true, photoIds: [], ordered: true, code: '',
      lock: newLock(`DEMO-${id}`, { lat: b.lat, lng: b.lng }, 96 - i * 5),
    });
    for (const [j, [rater, rating, condition, comment]] of b.reviews.entries()) {
      const from = now - (6 + j * 9 + i) * 24 * HOUR;
      const booking: DBooking = {
        id: s.nextId++, boatId: id, renterId: rater + 1, from, to: from + 3 * HOUR, status: 'completed', returnedAt: from + 3 * HOUR, track: [],
        cents: totalCents({ hourlyCents: b.hourly, dailyCents: b.daily }, new Date(from), new Date(from + 3 * HOUR)),
      };
      s.bookings.push(booking);
      s.reviews.push({ id: s.nextId++, bookingId: booking.id, boatId: id, author: firstName(rater + 1), rating, condition, comment, at: booking.to });
    }
  }
  return s;
}

function load(): State {
  try {
    const saved = JSON.parse(store?.getItem(KEY) ?? 'null') as State | null;
    if (saved && Date.now() - saved.savedAt < 12 * HOUR) return saved;
  } catch { /* rikkinäinen tallenne: aloitetaan alusta */ }
  return seed();
}

let state = load();
/** Kuvien osoitteet, joista käyttöliittymä lukee ne. */
export const photos = new Map(state.photos);
const sims = new Map<number, SimBoat>();

function save(): void {
  state.savedAt = Date.now();
  state.photos = [...photos];
  try { store?.setItem(KEY, JSON.stringify(state)); } catch { /* tila täynnä: demo jatkuu muistissa */ }
}

// ---- Tapahtumat ----
const listeners = new Set<(event: string, data: unknown) => void>();
export function subscribe(fn: (event: string, data: unknown) => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
const emit = (event: string, data: unknown = {}) => listeners.forEach((fn) => fn(event, data));

// ---- Näkymät ----
const active = (boatId: number) => state.bookings.find((k) => k.boatId === boatId && k.status === 'active');
const mean = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
const alertsOf = (boatId: number) => state.alerts.filter((a) => a.boatId === boatId);

function publicBoat(b: DBoat, from = Date.now(), to = from): Boat {
  const out = active(b.id);
  const moved = alertsOf(b.id).some((a) => a.kind === 'moved');
  const booked = state.bookings.some((k) => k.boatId === b.id && (
    ((k.status === 'confirmed' || k.status === 'active') && (from === to ? k.from <= from && k.to > from : k.from < to && k.to > from))
    || (k.status === 'active' && k.to <= from && from < Date.now() + HOUR)));
  const at = out || moved || !b.lock ? home(b) : b.lock.pos;
  const reviews = state.reviews.filter((r) => r.boatId === b.id);
  return {
    id: b.id, ownerId: b.ownerId, ownerName: firstName(b.ownerId), name: b.name, place: b.place, description: b.description,
    lat: at.lat, lng: at.lng, homeLat: b.homeLat, homeLng: b.homeLng, radiusM: b.radiusM,
    status: booked ? 'rented' : moved ? 'unavailable' : 'available',
    seats: b.seats, lengthCm: b.lengthCm, lifeJackets: b.lifeJackets, condition: b.condition, conditionNote: b.conditionNote,
    hourlyCents: b.hourlyCents, dailyCents: b.dailyCents, photoIds: b.photoIds,
    rating: mean(reviews.map((r) => r.rating)), renterCondition: mean(reviews.map((r) => r.condition)), reviewCount: reviews.length,
  };
}

function bookingView(k: DBooking): Booking {
  const b = boatById(k.boatId);
  const isActive = k.status === 'active';
  const { lock } = b;
  return {
    id: k.id, boatId: b.id, boatName: b.name, place: b.place, photoId: b.photoIds[0] ?? null, startsAt: iso(k.from), endsAt: iso(k.to),
    totalCents: k.cents, status: k.status, returnedAt: k.returnedAt === null ? null : iso(k.returnedAt),
    reviewed: state.reviews.some((r) => r.bookingId === k.id), alerts: isActive ? alertsOf(b.id).map((a) => a.kind) : [],
    homeLat: b.homeLat, homeLng: b.homeLng, radiusM: b.radiusM, ownerName: PEOPLE[b.ownerId - 1]![1], ownerPhone: null,
    paymentInfo: k.status === 'cancelled' ? null : b.paymentInfo,
    lock: lock && (isActive || k.status === 'confirmed') ? { state: lock.state, desiredState: lock.desired, battery: lock.battery, seenAt: iso(lock.seenAt) } : null,
    position: isActive && lock ? lock.pos : null, demo: isActive,
  };
}

function myBoat(b: DBoat): MyBoat {
  const { ownerId: _owner, ordered, code: _code, lock, ...rest } = b;
  const done = state.bookings.filter((k) => k.boatId === b.id && k.status === 'completed');
  return {
    ...rest, orderStatus: ordered ? (lock ? 'done' : 'received') : null,
    alerts: alertsOf(b.id).map((a) => ({ id: a.id, kind: a.kind, createdAt: iso(a.at) })),
    completed: { count: done.length, cents: done.reduce((sum, k) => sum + k.cents, 0) },
    lock: lock && { serial: lock.serial, simulated: true, state: lock.state, desiredState: lock.desired, battery: lock.battery, lat: lock.pos.lat, lng: lock.pos.lng, seenAt: iso(lock.seenAt) },
    bookings: state.bookings.filter((k) => k.boatId === b.id && (k.status === 'confirmed' || k.status === 'active')).sort((x, y) => x.from - y.from)
      .map((k) => ({ id: k.id, startsAt: iso(k.from), endsAt: iso(k.to), totalCents: k.cents, status: k.status as 'confirmed' | 'active', renterName: PEOPLE[k.renterId - 1]![1], renterPhone: null })),
  };
}

// ---- Apurit ----
const boatById = (id: number) => state.boats.find((b) => b.id === id) ?? fail(404, 'Venettä ei löytynyt.');
const me = () => state.userId ?? fail(401, 'Kirjaudu ensin sisään.');
const ownBoat = (id: number) => { const b = boatById(id); return b.ownerId === me() ? b : fail(404, 'Venettä ei löytynyt.'); };
const user = (): User | null => state.userId === null ? null : { id: state.userId, email: PEOPLE[state.userId - 1]![0], name: PEOPLE[state.userId - 1]![1], phone: null };
const clear = (boatId: number, kinds: AlertKind[]) => { state.alerts = state.alerts.filter((a) => a.boatId !== boatId || !kinds.includes(a.kind)); };
function raise(boatId: number, bookingId: number | null, kind: AlertKind): void {
  if (!alertsOf(boatId).some((a) => a.kind === kind)) state.alerts.push({ id: state.nextId++, boatId, bookingId, kind, at: Date.now() });
}
function checkBoat(input: BoatInput): BoatInput {
  if (!validHome({ lat: input.homeLat, lng: input.homeLng })) fail(400, 'Valitse kotiranta Pyhäjärven rannalta. Palvelu toimii toistaiseksi vain siellä.');
  return input;
}

interface Times { startsAt: Date | string; endsAt: Date | string; expectedCents: number }
/** Samat säännöt uudelle varaukselle ja ajan vaihdolle. */
function checkTime(b: DBoat, renterId: number, { startsAt, endsAt, expectedCents }: Times) {
  const [from, to] = [new Date(startsAt).getTime(), new Date(endsAt).getTime()];
  if (b.ownerId === renterId) fail(400, 'Et voi vuokrata omaa venettäsi.');
  if (!b.listed || !b.lock) fail(404, 'Vene ei ole enää vuokrattavana.');
  if (from < Date.now() - 10 * 60_000) fail(400, 'Alkamisaika on jo mennyt.');
  if (from > Date.now() + 180 * 24 * HOUR) fail(400, 'Voit varata enintään puoli vuotta eteenpäin.');
  if (to - from < HOUR) fail(400, 'Lyhin vuokra-aika on yksi tunti.');
  if (to - from > MAX_BOOKING_DAYS * 24 * HOUR) fail(400, `Pisin vuokra-aika on ${MAX_BOOKING_DAYS} vuorokautta.`);
  const cents = totalCents(b, new Date(from), new Date(to));
  if (cents !== expectedCents) fail(409, 'Hinta on muuttunut. Tarkista uusi hinta ja vahvista uudelleen.');
  const { status } = publicBoat(b, from, to);
  if (status === 'unavailable') fail(409, 'Venettä ei voi juuri nyt varata.');
  if (status === 'rented') fail(409, 'Vene on jo varattu tuolle ajalle.');
  return { from, to, cents };
}

function book({ boatId, ...times }: Times & { boatId: number }) {
  const renterId = me();
  const k: DBooking = { id: state.nextId++, boatId, renterId, ...checkTime(boatById(boatId), renterId, times), status: 'confirmed', returnedAt: null, track: [] };
  state.bookings.push(k);
  return { booking: bookingView(k) };
}

function act(k: DBooking, what: string, body: any) {
  const b = boatById(k.boatId);
  const lock = b.lock!;
  const isRenter = k.renterId === me();
  if (!isRenter && b.ownerId !== me()) fail(404, 'Varausta ei löytynyt.');
  if (!isRenter && what !== 'return' && what !== 'cancel') fail(404, 'Varausta ei löytynyt.');
  const mustBe = (status: Booking['status'], message: string) => { if (k.status !== status) fail(409, message); };
  if (what === 'unlock') {
    if (k.status === 'confirmed') {
      if (Date.now() < k.from) fail(409, 'Lukko avautuu vasta, kun vuokra-aikasi alkaa.');
      if (Date.now() >= k.to) fail(409, 'Vuokra-aika on jo päättynyt.');
      if (active(b.id)) fail(409, 'Edellinen vuokraaja ei ole vielä palauttanut venettä. Soita omistajalle.');
      k.status = 'active';
      clear(b.id, ['moved', 'open']);
    } else mustBe('active', 'Varaus ei ole enää voimassa.');
    lock.desired = 'unlocked';
  } else if (what === 'lock') {
    mustBe('active', 'Vuokraus ei ole käynnissä.');
    lock.desired = 'locked';
  } else if (what === 'return') {
    mustBe('active', 'Vuokraus ei ole käynnissä.');
    const away = distanceM(lock.pos, home(b));
    if (isRenter && away > RETURN_RADIUS_M) fail(409, `Vene on vielä ${Math.round(away / 10) * 10} metrin päässä kotirannasta. Palauta se lähtöpaikkaan.`);
    Object.assign(k, { status: 'completed', returnedAt: Date.now(), track: [] });
    lock.desired = 'locked';
    clear(b.id, ['outside', 'late']);
    if (away > MOVED_RADIUS_M) raise(b.id, null, 'moved');
    sims.delete(b.id);
  } else if (what === 'change') {
    mustBe('confirmed', 'Vain alkamattoman varauksen aikaa voi vaihtaa.');
    // Oma vanha aika ei saa estää uutta.
    k.status = 'cancelled';
    try { Object.assign(k, checkTime(b, k.renterId, body)); } finally { k.status = 'confirmed'; }
  } else if (what === 'cancel') {
    mustBe('confirmed', 'Vain alkamattoman varauksen voi perua.');
    k.status = 'cancelled';
  } else if (what === 'review') {
    mustBe('completed', 'Voit arvioida veneen, kun olet palauttanut sen.');
    if (state.reviews.some((r) => r.bookingId === k.id)) fail(409, 'Olet jo arvioinut tämän vuokrauksen.');
    state.reviews.unshift({ id: state.nextId++, bookingId: k.id, boatId: b.id, author: firstName(k.renterId), rating: body.rating, condition: body.condition, comment: String(body.comment ?? '').trim(), at: Date.now() });
  } else fail(404, 'Ei löytynyt.');
  return { ok: true };
}

async function addPhoto(b: DBoat, body: unknown) {
  if (b.photoIds.length >= 8) fail(409, 'Veneellä voi olla enintään 8 kuvaa.');
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new DemoError(400, 'Kuvaa ei voitu lukea.'));
    reader.readAsDataURL(body as Blob);
  });
  const id = state.nextId++;
  photos.set(id, url);
  b.photoIds = [...b.photoIds, id];
  return { id };
}

// ---- Pyynnöt ----
type Handler = (m: string[], body: any, query: URLSearchParams) => unknown;
const booking = (id: string | undefined) => state.bookings.find((k) => k.id === Number(id)) ?? fail(404, 'Varausta ei löytynyt.');
const routes: [method: string, path: RegExp, handler: Handler][] = [
  ['GET', /^\/auth\/me$/, () => ({ user: user(), demo: true })],
  ['POST', /^\/auth\/login$/, (_m, body) => {
    const index = PEOPLE.findIndex(([email]) => email === body.email);
    if (index !== RENTER && index !== OWNER) fail(401, 'Valitse jompikumpi demotili.');
    state.userId = index + 1;
    return { user: user() };
  }],
  // Omistajan näkymä avautuu sille, jonka vene Veeralla on tai oli viimeksi. Muuten hälytys jäisi näkemättä.
  ['POST', /^\/demo\/owner$/, () => {
    const recent = state.bookings.filter((k) => k.renterId === RENTER + 1 && k.status !== 'cancelled' && k.to > Date.now() - 24 * HOUR);
    const k = recent.find((x) => x.status === 'active') ?? recent.at(-1);
    state.userId = k ? boatById(k.boatId).ownerId : OWNER + 1;
    return { user: user() };
  }],
  ['POST', /^\/auth\/logout$/, () => { state.userId = null; }],
  ['POST', /^\/demo\/reset$/, () => { const { userId } = state; state = seed(); state.userId = userId; photos.clear(); sims.clear(); }],
  // Ennuste on demossakin oikea. Ilman sitä käyttöliittymä jättää tuulen mainitsematta.
  ['GET', /^\/wind$/, async () => ({ hours: await fetchWind().catch(() => []) })],
  ['GET', /^\/boats$/, (_m, _b, q) => {
    const [from, to] = q.has('from') ? [new Date(q.get('from')!).getTime(), new Date(q.get('to')!).getTime()] : [undefined, undefined];
    return { boats: state.boats.filter((b) => b.listed && b.lock).map((b) => publicBoat(b, from, to)) };
  }],
  ['GET', /^\/boats\/(\d+)$/, ([id]) => {
    const b = boatById(Number(id));
    if (!b.listed || !b.lock) fail(404, 'Venettä ei löytynyt tai se ei ole enää vuokrattavana.');
    return {
      boat: publicBoat(b),
      reviews: state.reviews.filter((r) => r.boatId === b.id).sort((x, y) => y.at - x.at).map((r) => ({ id: r.id, rating: r.rating, condition: r.condition, comment: r.comment, author: r.author, createdAt: iso(r.at) })),
      booked: state.bookings.filter((k) => k.boatId === b.id && (k.status === 'confirmed' || k.status === 'active') && k.to > Date.now()).sort((x, y) => x.from - y.from).map((k) => ({ from: iso(k.from), to: iso(k.to) })),
    };
  }],
  ['GET', /^\/my\/boats$/, () => ({ lockPriceCents: null, boats: state.boats.filter((b) => b.ownerId === me()).map(myBoat) })],
  ['POST', /^\/boats$/, (_m, body) => {
    const b: DBoat = { ...checkBoat(body), id: state.nextId++, ownerId: me(), photoIds: [], ordered: false, code: '', lock: null };
    state.boats.push(b);
    return { id: b.id };
  }],
  ['PUT', /^\/boats\/(\d+)$/, ([id], body) => {
    const b = ownBoat(Number(id));
    const moved = body.homeLat !== b.homeLat || body.homeLng !== b.homeLng;
    if ((moved || body.radiusM !== b.radiusM) && active(b.id)) fail(409, 'Kotirantaa ja aluetta ei voi muuttaa kesken vuokrauksen.');
    Object.assign(b, checkBoat(body));
    if (moved && b.lock) b.lock.pos = home(b);
    return { id: b.id };
  }],
  ['POST', /^\/boats\/(\d+)\/photos$/, ([id], body) => addPhoto(ownBoat(Number(id)), body)],
  ['DELETE', /^\/boats\/(\d+)\/photos\/(\d+)$/, ([id, photoId]) => {
    const b = ownBoat(Number(id));
    b.photoIds = b.photoIds.filter((p) => p !== Number(photoId));
    photos.delete(Number(photoId));
  }],
  ['POST', /^\/boats\/(\d+)\/lock-order$/, ([id]) => {
    const b = ownBoat(Number(id));
    if (b.lock) fail(409, 'Veneellä on jo lukko.');
    b.ordered = true;
    b.code = `DEMO0-${String(b.id).padStart(5, '0')}`;
    return { demoPairingCode: b.code };
  }],
  ['POST', /^\/boats\/(\d+)\/lock$/, ([id], body) => {
    const b = ownBoat(Number(id));
    if (b.lock) fail(409, 'Veneellä on jo lukko.');
    if (!b.code || String(body.code).trim().toUpperCase() !== b.code) fail(400, 'Koodi ei kelpaa. Tarkista koodi lukon pakkauksesta.');
    b.lock = newLock(`DEMO-${b.id}`, home(b), 100);
    return { ok: true };
  }],
  ['GET', /^\/bookings$/, () => {
    const rank = (k: DBooking) => (k.status === 'active' ? 0 : k.status === 'confirmed' ? 1 : 2);
    return { bookings: state.bookings.filter((k) => k.renterId === me()).sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? a.from - b.from : b.from - a.from)).map(bookingView) };
  }],
  ['GET', /^\/bookings\/(\d+)$/, ([id]) => {
    const k = booking(id);
    if (k.renterId !== me()) fail(404, 'Varausta ei löytynyt.');
    return { booking: bookingView(k), track: k.track };
  }],
  ['POST', /^\/bookings$/, (_m, body) => book(body)],
  ['POST', /^\/bookings\/(\d+)\/(\w+)$/, ([id, what], body) => act(booking(id), what!, body)],
  ['POST', /^\/demo\/bookings\/(\d+)\/move$/, ([id], body) => {
    const k = booking(id);
    if (k.status !== 'active' || k.renterId !== me()) fail(404, 'Varausta ei löytynyt.');
    Object.assign(simOf(boatById(k.boatId)), { goal: body.goal as SimGoal, target: null });
    return { ok: true };
  }],
];

export async function handle(method: string, path: string, body?: unknown): Promise<unknown> {
  const url = new URL(path, 'http://demo');
  for (const [m, pattern, handler] of routes) {
    const match = m === method && pattern.exec(url.pathname);
    if (!match) continue;
    // Kopio, ettei käyttöliittymä pääse vahingossa muuttamaan "palvelimen" tilaa.
    const result = structuredClone(await handler(match.slice(1), body, url.searchParams)) ?? null;
    if (method !== 'GET') { save(); emit('boat'); emit('bookings'); emit('alerts'); }
    return result;
  }
  return fail(404, 'Ei löytynyt.');
}

// ---- Lukkojen ja veneiden simulointi ----
function simOf(b: DBoat): SimBoat {
  let sim = sims.get(b.id);
  if (!sim) sims.set(b.id, sim = { pos: b.lock!.pos, goal: 'lake', target: null });
  return sim;
}

export function tick(): void {
  let changed = false;
  for (const b of state.boats) {
    const { lock } = b;
    if (!lock) continue;
    lock.seenAt = Date.now();
    const k = active(b.id);
    if (!k && lock.state === lock.desired) continue;
    if (k && lock.state === 'unlocked' && lock.desired === 'unlocked') {
      const sim = simOf(b);
      stepBoat(sim, home(b), b.radiusM);
      lock.pos = sim.pos;
      k.track = [...k.track.slice(-999), sim.pos];
    }
    lock.state = lock.desired;
    if (k) {
      const before = state.alerts.length;
      if (distanceM(lock.pos, home(b)) > b.radiusM) raise(b.id, k.id, 'outside'); else clear(b.id, ['outside']);
      if (Date.now() > k.to) raise(b.id, k.id, 'late');
      if (state.alerts.length !== before) emit('alerts');
    }
    emit('position', { boatId: b.id, bookingId: k?.id ?? null, lat: lock.pos.lat, lng: lock.pos.lng, lockState: lock.state, battery: lock.battery, seenAt: iso(lock.seenAt) });
    changed = true;
  }
  for (const k of state.bookings) if (k.status === 'confirmed' && k.to < Date.now()) { k.status = 'expired'; changed = true; }
  if (changed) save();
}

export function start(): void {
  setInterval(tick, TICK_MS);
}
