import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { HOUR } from '../../shared/pricing.ts';
import { api, type BookingDetails, type MyBoat, type PositionEvent, type User } from './api.ts';

// ---- Kirjautunut käyttäjä ----
export function useMe() {
  const { data } = useQuery({ queryKey: ['me'], queryFn: () => api<{ user: User | null; demo: boolean }>('GET', '/auth/me'), staleTime: Infinity });
  return { user: data?.user ?? null, demo: data?.demo ?? false, ready: data !== undefined };
}

// ---- Haluttu vuokra-aika, yhteinen haulle ja varaukselle ----
export interface When { start: Date | null; hours: number }
const WhenContext = createContext<[When, (w: When) => void]>([{ start: null, hours: 2 }, () => {}]);
export const useWhen = () => useContext(WhenContext);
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
  const when = useState<When>({ start: null, hours: 2 });
  const [notice, setNotice] = useState<Notice | null>(null);
  const show = useCallback((text: string, bad = false) => setNotice({ id: Date.now(), text, bad }), []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.bad ? 7000 : 4000);
    return () => clearTimeout(timer);
  }, [notice]);
  return (
    <WhenContext value={when}>
      <NoticeContext value={show}>
        {children}
        <div className="notice-area" role="status">
          {notice && <button key={notice.id} className={notice.bad ? 'notice bad' : 'notice'} onClick={() => setNotice(null)}>{notice.text}</button>}
        </div>
      </NoticeContext>
    </WhenContext>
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
    const source = new EventSource('/api/stream');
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
