export interface User { id: number; email: string; name: string; phone: string | null }
export type Status = 'available' | 'rented' | 'unavailable';
export type AlertKind = 'outside' | 'moved' | 'late' | 'open';
export type LockState = 'locked' | 'unlocked';

export interface Boat {
  id: number; ownerId: number; ownerName: string; name: string; place: string; description: string;
  lat: number; lng: number; homeLat: number; homeLng: number; radiusM: number; status: Status;
  seats: number; lengthCm: number | null; lifeJackets: number; condition: number; conditionNote: string;
  hourlyCents: number; dailyCents: number | null; photoIds: number[];
  rating: number | null; renterCondition: number | null; reviewCount: number;
}
export interface Review { id: number; rating: number; condition: number; comment: string; createdAt: string; author: string }
export interface BoatDetails { boat: Boat; reviews: Review[]; booked: { from: string; to: string }[] }

export interface Booking {
  id: number; boatId: number; boatName: string; place: string; photoId: number | null;
  startsAt: string; endsAt: string; totalCents: number;
  status: 'confirmed' | 'active' | 'completed' | 'cancelled' | 'expired';
  returnedAt: string | null; reviewed: boolean; alerts: AlertKind[];
  homeLat: number; homeLng: number; radiusM: number; ownerName: string; ownerPhone: string | null; paymentInfo: string | null;
  lock: { state: LockState; desiredState: LockState; battery: number | null; seenAt: string } | null;
  position: { lat: number; lng: number } | null;
  demo: boolean;
}
export interface BookingDetails { booking: Booking; track: { lat: number; lng: number }[] }

export interface BoatInput {
  name: string; place: string; description: string; seats: number; lengthCm: number | null; lifeJackets: number;
  condition: number; conditionNote: string; hourlyCents: number; dailyCents: number | null; paymentInfo: string;
  homeLat: number; homeLng: number; radiusM: number; listed: boolean;
}
export interface MyBoat extends BoatInput {
  id: number; photoIds: number[]; orderStatus: 'received' | 'shipped' | 'done' | null;
  alerts: { id: number; kind: AlertKind; createdAt: string }[];
  completed: { count: number; cents: number };
  lock: {
    serial: string; simulated: boolean; state: LockState; desiredState: LockState;
    battery: number | null; lat: number | null; lng: number | null; seenAt: string | null;
  } | null;
  bookings: { id: number; startsAt: string; endsAt: string; totalCents: number; status: 'confirmed' | 'active'; renterName: string; renterPhone: string | null }[];
}
export interface PositionEvent { boatId: number; bookingId: number | null; lat: number | null; lng: number | null; lockState: LockState; battery: number | null; seenAt: string }

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

/** GitHub Pages -demo: ei palvelinta, vaan pyynnöt käsitellään selaimessa. */
export const DEMO_SITE = import.meta.env.VITE_DEMO_SITE === 'true';
let demoPhotos: Map<number, string> | undefined;
const demo = import.meta.env.VITE_DEMO_SITE === 'true'
  ? import('./demo/backend.ts').then((m) => { demoPhotos = m.photos; m.start(); return m; })
  : undefined;

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  if (demo) {
    const { handle, DemoError } = await demo;
    return handle(method, path, body).catch((err) => { throw err instanceof DemoError ? new ApiError(err.status, err.message) : err; }) as Promise<T>;
  }
  const isBlob = body instanceof Blob;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      ...(body === undefined ? {} : { headers: { 'Content-Type': isBlob ? body.type : 'application/json' }, body: isBlob ? body : JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, 'Ei yhteyttä. Tarkista verkko ja yritä uudelleen.');
  }
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* välityspalvelimen virhesivu */ }
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'Palvelin ei vastaa. Yritä hetken päästä uudelleen.');
  return data as T;
}

export const photoUrl = (id: number) => demoPhotos?.get(id) ?? `/api/photos/${id}`;

export interface LiveSource {
  addEventListener(event: string, fn: (e: { data: string }) => void): void;
  onopen: (() => void) | null;
  onerror: (() => void) | null;
  close(): void;
}
export function openLive(): LiveSource {
  if (!demo) return new EventSource('/api/stream') as LiveSource;
  const handlers: [string, (e: { data: string }) => void][] = [];
  const stop = demo.then((m) => m.subscribe((event, data) => {
    for (const [name, fn] of handlers) if (name === event) fn({ data: JSON.stringify(data) });
  }));
  return { addEventListener: (name, fn) => void handlers.push([name, fn]), onopen: null, onerror: null, close: () => void stop.then((f) => f()) };
}

/** Pienentää kuvan puhelimessa ennen lähetystä. Safari muuntaa samalla HEIC-kuvan JPEG:ksi. */
export async function shrinkPhoto(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  const scale = Math.min(1, (DEMO_SITE ? 900 : 1800) / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob ?? file), 'image/jpeg', 0.85));
}
