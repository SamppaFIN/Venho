import { randomBytes, randomInt } from 'node:crypto';
import { distanceM } from '../../../shared/geo.ts';
import { sha256 } from '../auth.ts';
import { publishBoat } from '../boats.ts';
import { MOVED_RADIUS_M, TRACK_RETENTION_DAYS } from '../config.ts';
import { many, one, pool, tx, type Db } from '../db.ts';
import { publish } from '../events.ts';

export type LockState = 'locked' | 'unlocked';
export interface Telemetry {
  state: LockState;
  battery?: number | undefined;
  fix?: { lat: number; lng: number; accuracyM: number } | undefined;
}

/** Luo lukon. Selväkieliset avaimet palautetaan vain kerran, kantaan tallentuvat tiivisteet. */
export async function createLock(db: Db, options: { simulated: boolean; serial?: string }) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const code = Array.from({ length: 10 }, () => alphabet[randomInt(alphabet.length)]).join('');
  const pairingCode = `${code.slice(0, 5)}-${code.slice(5)}`;
  const deviceKey = randomBytes(32).toString('base64url');
  const serial = options.serial ?? `${options.simulated ? 'SIM' : 'VL'}-${randomBytes(4).toString('hex').toUpperCase()}`;
  const row = await one(
    db,
    `insert into locks (serial, pairing_code_hash, device_key_hash, simulated) values ($1, $2, $3, $4) returning id`,
    [serial, sha256(pairingCode), sha256(deviceKey), options.simulated],
  );
  return { id: row!.id as number, serial, pairingCode, deviceKey };
}

async function openAlert(db: Db, boatId: number, bookingId: number | null, kind: string): Promise<boolean> {
  const row = await one(
    db,
    `insert into alerts (boat_id, booking_id, kind) values ($1, $2, $3)
     on conflict (boat_id, kind) where resolved_at is null do nothing returning id`,
    [boatId, bookingId, kind],
  );
  return row !== undefined;
}

export async function resolveAlerts(db: Db, boatId: number, kinds: string[]): Promise<boolean> {
  const rows = await many(
    db,
    'update alerts set resolved_at = now() where boat_id = $1 and kind = any($2) and resolved_at is null returning id',
    [boatId, kinds],
  );
  return rows.length > 0;
}

/**
 * Pyytää lukkoa vaihtamaan tilaa. Laite saa pyynnön vastauksena seuraavaan ilmoitukseensa.
 * Jos valittu lukkotoimittaja tarjoaa oman pilvirajapinnan, sen kutsu lisätään tähän.
 */
export async function setDesiredState(db: Db, boatId: number, state: LockState): Promise<void> {
  await db.query('update locks set desired_state = $2 where boat_id = $1', [boatId, state]);
}

/** Käsittelee lukon tilailmoituksen: tallentaa sijainnin, tarkistaa alueen ja kertoo halutun tilan. */
export async function ingestTelemetry(lockId: number, t: Telemetry): Promise<{ desiredState: LockState }> {
  const result = await tx(async (db) => {
    const before = await one(db, 'select * from locks where id = $1 for update', [lockId]);
    const lock = await one(
      db,
      `update locks set reported_state = $2, battery = coalesce($3, battery), lat = coalesce($4, lat),
         lng = coalesce($5, lng), accuracy_m = coalesce($6, accuracy_m), seen_at = now()
       where id = $1 returning *`,
      [lockId, t.state, t.battery ?? null, t.fix?.lat ?? null, t.fix?.lng ?? null, t.fix?.accuracyM ?? null],
    );
    if (!lock?.boat_id) return { lock, boat: undefined, booking: undefined, alertsChanged: false, boatChanged: false };

    const boat = (await one(db, 'select * from boats where id = $1', [lock.boat_id]))!;
    const booking = await one(db, `select * from bookings where boat_id = $1 and status = 'active'`, [boat.id]);
    let alertsChanged = false;
    if (t.state === 'locked') alertsChanged = await resolveAlerts(db, boat.id, ['open']);

    if (t.fix) {
      const distance = distanceM(t.fix, { lat: boat.home_lat, lng: boat.home_lng });
      const kind = booking ? 'outside' : 'moved';
      const limit = booking ? boat.radius_m : MOVED_RADIUS_M;
      if (booking) {
        await db.query('insert into positions (boat_id, booking_id, lat, lng) values ($1, $2, $3, $4)', [
          boat.id, booking.id, t.fix.lat, t.fix.lng,
        ]);
      }
      // GPS-tarkkuus luetaan vuokraajan hyväksi, jotta epätarkka paikannus ei hälytä turhaan.
      if (distance - t.fix.accuracyM > limit) alertsChanged = (await openAlert(db, boat.id, booking?.id ?? null, kind)) || alertsChanged;
      else if (distance <= limit) alertsChanged = (await resolveAlerts(db, boat.id, [kind])) || alertsChanged;
    }
    const movedOnMap = !booking && t.fix !== undefined &&
      (before?.lat == null || distanceM(t.fix, { lat: before.lat, lng: before.lng }) > 5);
    const wasOffline = !before?.seen_at || Date.now() - before.seen_at.getTime() > 5 * 60_000;
    return { lock, boat, booking, alertsChanged, boatChanged: movedOnMap || wasOffline || (alertsChanged && !booking) };
  });

  const { lock, boat, booking } = result;
  if (boat) {
    const audience = [boat.owner_id, ...(booking ? [booking.renter_id] : [])];
    publish('position', {
      boatId: boat.id, bookingId: booking?.id ?? null, lat: lock!.lat, lng: lock!.lng,
      lockState: lock!.reported_state, battery: lock!.battery, seenAt: lock!.seen_at,
    }, audience);
    if (result.alertsChanged) publish('alerts', { boatId: boat.id }, audience);
    if (result.boatChanged) await publishBoat(boat.id);
  }
  return { desiredState: lock?.desired_state ?? 'locked' };
}

/** Minuutin välein ajettava siivous: myöhästymiset, auki jääneet lukot ja vanhat reitit. */
export async function sweep(): Promise<void> {
  const changed = new Map<number, number[]>();
  await tx(async (db) => {
    const late = await many(
      db,
      `select k.id, k.boat_id, k.renter_id, b.owner_id from bookings k join boats b on b.id = k.boat_id
       where k.status = 'active' and k.ends_at < now()`,
    );
    for (const k of late) if (await openAlert(db, k.boat_id, k.id, 'late')) changed.set(k.boat_id, [k.owner_id, k.renter_id]);

    const open = await many(
      db,
      `select l.boat_id, b.owner_id from locks l join boats b on b.id = l.boat_id
       where l.desired_state = 'locked' and l.reported_state = 'unlocked'
         and not exists (select 1 from bookings k where k.boat_id = b.id
           and (k.status = 'active' or k.returned_at > now() - interval '5 minutes'))`,
    );
    for (const l of open) if (await openAlert(db, l.boat_id, null, 'open')) changed.set(l.boat_id, [l.owner_id]);

    await db.query(`update bookings set status = 'expired' where status = 'confirmed' and ends_at < now()`);
    await db.query(`delete from positions where at < now() - make_interval(days => $1)`, [TRACK_RETENTION_DAYS]);
    await db.query('delete from sessions where expires_at < now()');
  });
  for (const [boatId, users] of changed) publish('alerts', { boatId }, users);
}

export const sweepNow = () => sweep().catch((err) => console.error('Siivous epäonnistui:', err));
export const lockByDeviceKey = (key: string) =>
  one<{ id: number }>(pool, 'select id from locks where device_key_hash = $1', [sha256(key)]);
