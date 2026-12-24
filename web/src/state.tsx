import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { HOUR, totalCents } from '../../shared/pricing.ts';
import { lightAt } from '../../shared/sun.ts';
import type { WindHour } from '../../shared/wind.ts';
import { api, DEMO_SITE, openLive, type Boat, type Booking, type BookingDetails, type MyBoat, type PositionEvent, type User } from './api.ts';
import { FIRST_PLAN, type Plan } from './plan.ts';

// ---- Kirjautunut käyttäjä ----
export function useMe() {
  const { data } = useQuery({ queryKey: ['me'], queryFn: () => api<{ user: User | null; demo: boolean }>('GET', '/auth/me'), staleTime: Infinity });
  return { user: data?.user ?? null, demo: data?.demo ?? false, ready: data !== undefined };
}

/** Kirjautuu ja tyhjentää edellisen käyttäjän tiedot välimuistista. */
export function useEnter() {
  const client = useQueryClient();
  const { demo } = useMe();
  return useCallback(async (path: string, body: object) => {
    const { user } = await api<{ user: User }>('POST', path, body);
    client.removeQueries({ predicate: (q) => !['me', 'boats', 'wind'].includes(String(q.queryKey[0])) });
    client.setQueryData(['me'], { user, demo });
    return user;
  }, [client, demo]);
}

// ---- Suunniteltu reissu, yhteinen etusivulle ja varaukselle ----
export interface When { start: Date | null; hours: number }
const PlanContext = createContext<[Plan, (change: Partial<Plan>) => void]>([FIRST_PLAN, () => {}]);
export const usePlan = () => useContext(PlanContext);
/** Tyhjä alkamisaika tarkoittaa "nyt". */
export function windowOf(w: When): { from: Date; to: Date } {
  const from = w.start ?? new Date();
  return { from, to: new Date(from.getTime() + w.hours * HOUR) };
}

// ---- Lyhyet ilmoitukset ----
type Notice = { id: number; text: string; bad: boolean };
const NoticeContext = createContext<(text: string, bad?: boolean) => void>(() => {});
export const useNotice = () => useContext(NoticeContext);

export function AppState({ children }: { children: ReactNode }) {
  const [plan, setPlan] = useState(FIRST_PLAN);
  const change = useCallback((next: Partial<Plan>) => setPlan((old) => ({ ...old, ...next })), []);
  const planning = useMemo(() => [plan, change] as [Plan, typeof change], [plan, change]);
  const [notice, setNotice] = useState<Notice | null>(null);
  const show = useCallback((text: string, bad = false) => setNotice({ id: Date.now(), text, bad }), []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.bad ? 7000 : 4000);
    return () => clearTimeout(timer);
  }, [notice]);
  return (
    <PlanContext value={planning}>
      <NoticeContext value={show}>
        {children}
        <div className="notice-area" role="status">
          {notice && <button key={notice.id} className={notice.bad ? 'notice bad' : 'notice'} onClick={() => setNotice(null)}>{notice.text}</button>}
        </div>
      </NoticeContext>
    </PlanContext>
  );
}

/** Tekee pyynnön, näyttää virheen ilmoituksena ja kertoo, onko pyyntö kesken. */
export function useAction() {
  const show = useNotice();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await fn();
      if (done) show(done);
      return true;
    } catch (err) {
      show(err instanceof Error ? err.message : 'Jokin meni vikaan.', true);
      return false;
    } finally {
      setBusy(false);
    }
  }, [show]);
  return [run, busy] as const;
}

// ---- Varaaminen ----
/** Varaus, joka jäi odottamaan kirjautumista. Kulkee selaimen historiassa kirjautumissivun läpi. */
export interface Asked extends When { boatId: number; cents: number }

/** Varaa veneen ja avaa varauksen. Jos pitää ensin kirjautua, varaus tehdään loppuun heti sen jälkeen. */
export function useBook(boat: Boat | undefined) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const { user } = useMe();
  const enter = useEnter();
  const [run, busy] = useAction();
  const { pathname, state } = useLocation();
  const asked = (state as { book?: Asked } | null)?.book;
  const resumed = useRef(false);

  const book = async (boatId: number, when: When, cents: number) => {
    if (!user && !DEMO_SITE) return void navigate('/tili', { state: { next: pathname, book: { boatId, start: when.start, hours: when.hours, cents } satisfies Asked } });
    const { from, to } = windowOf(when);
    let created: Booking | undefined;
    const ok = await run(async () => {
      // Demossa kirjautuminen ei saa katkaista reissua.
      if (!user) await enter('/auth/login', { email: 'vuokraaja@venho.example' });
      created = (await api<{ booking: Booking }>('POST', '/bookings', { boatId, startsAt: from, endsAt: to, expectedCents: cents })).booking;
    });
    // Siirrytään ensin, ettei etusivu ehdi ehdottaa seuraavaa venettä.
    if (ok && created) navigate(`/varaukset/${created.id}`);
    for (const key of ['boats', 'boat', 'bookings']) void client.invalidateQueries({ queryKey: [key] });
  };

  useEffect(() => {
    if (!asked || !user || boat?.id !== asked.boatId || resumed.current) return;
    resumed.current = true;
    navigate(pathname, { replace: true, state: null });
    void book(asked.boatId, asked, asked.cents);
  }, [asked, user, boat?.id]);

  return [(when: When) => { const { from, to } = windowOf(when); return boat && book(boat.id, when, totalCents(boat, from, to)); }, busy] as const;
}

// ---- Reaaliaikaiset päivitykset ----
function applyPosition(client: QueryClient, p: PositionEvent) {
  if (p.bookingId !== null) {
    client.setQueryData<BookingDetails>(['booking', p.bookingId], (old) => {
      if (!old?.booking.lock) return old;
      const at = p.lat !== null && p.lng !== null ? { lat: p.lat, lng: p.lng } : null;
      return {
        booking: { ...old.booking, position: at ?? old.booking.position, lock: { ...old.booking.lock, state: p.lockState, battery: p.battery, seenAt: p.seenAt } },
        track: at ? [...old.track.slice(-999), at] : old.track,
      };
    });
  }
  client.setQueryData<{ boats: MyBoat[]; lockPriceCents: number | null }>(['my-boats'], (old) => old && {
    ...old,
    boats: old.boats.map((b) => (b.id === p.boatId && b.lock ? { ...b, lock: { ...b.lock, lat: p.lat, lng: p.lng, state: p.lockState, battery: p.battery, seenAt: p.seenAt } } : b)),
  });
}

export function useLiveUpdates() {
  const client = useQueryClient();
  const { user, ready } = useMe();
  const userId = user?.id;
  const keys = useMemo(() => ({ boat: ['boats', 'boat'], bookings: ['bookings', 'booking', 'my-boats'], alerts: ['booking', 'my-boats'] }), []);
  useEffect(() => {
    if (!ready) return;
    const source = openLive();
    const pending = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = (names: string[]) => {
      names.forEach((n) => pending.add(n));
      timer ??= setTimeout(() => {
        pending.forEach((n) => void client.invalidateQueries({ queryKey: [n] }));
        pending.clear();
        timer = undefined;
      }, 400);
    };
    let dropped = false;
    source.onerror = () => { dropped = true; };
    source.onopen = () => { if (dropped) refresh(Object.values(keys).flat()); dropped = false; };
    for (const [event, names] of Object.entries(keys)) source.addEventListener(event, () => refresh(names));
    source.addEventListener('position', (e) => applyPosition(client, JSON.parse(e.data)));
    return () => { source.close(); clearTimeout(timer); };
  }, [client, ready, userId, keys]);
}

export function useNow(intervalMs = 15_000): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

// ---- Sää ja valo ----
/** Tuuliennuste. Tyhjä, jos ennustetta ei saada: silloin tuulesta ei sanota mitään. */
export function useWind(): WindHour[] {
  const { data } = useQuery({ queryKey: ['wind'], queryFn: () => api<{ hours: WindHour[] }>('GET', '/wind'), staleTime: 20 * 60_000, refetchInterval: 30 * 60_000 });
  return data?.hours ?? NO_WIND;
}
const NO_WIND: WindHour[] = [];

/** Näkymä tummuu auringon mukana. */
export function useLight(): void {
  const light = lightAt(new Date(useNow(60_000)));
  useEffect(() => { document.documentElement.dataset.light = light; }, [light]);
}
