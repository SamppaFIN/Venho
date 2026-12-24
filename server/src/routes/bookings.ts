import { Router } from 'express';
import { z } from 'zod';
import { distanceM } from '../../../shared/geo.ts';
import { HOUR, MAX_BOOKING_DAYS, totalCents } from '../../../shared/pricing.ts';
import { requireUser } from '../auth.ts';
import { publicBoat, publishBoat } from '../boats.ts';
import { config, LOCK_OFFLINE_MIN, RETURN_FIX_MAX_MIN, RETURN_RADIUS_M } from '../config.ts';
import { many, one, pool, tx, type Db } from '../db.ts';
import { publish } from '../events.ts';
import { HttpError, idParam, parse } from '../http.ts';
import { resolveAlerts, setDesiredState } from '../locks/service.ts';
import { setGoal } from '../locks/simulator.ts';

const TimeInput = z.object({ startsAt: z.coerce.date(), endsAt: z.coerce.date(), expectedCents: z.number().int() });
const BookingInput = TimeInput.extend({ boatId: z.number().int().positive() });
const ReviewInput = z.object({
  rating: z.number().int().min(1).max(5),
  condition: z.number().int().min(1).max(5),
  comment: z.string().trim().max(1500).default(''),
});

const BOOKING_SQL = `
  select k.*, b.owner_id, b.name as boat_name, b.place, b.home_lat, b.home_lng, b.radius_m, b.payment_info,
    o.name as owner_name, o.phone as owner_phone,
    l.id as lock_id, l.simulated, l.reported_state, l.desired_state, l.battery, l.lat, l.lng, l.accuracy_m, l.seen_at,
    (select min(p.id) from boat_photos p where p.boat_id = b.id) as photo_id,
    exists (select 1 from reviews r where r.booking_id = k.id) as reviewed,
    (select coalesce(json_agg(a.kind), '[]') from alerts a
      where a.booking_id = k.id and a.resolved_at is null) as alerts
  from bookings k
  join boats b on b.id = k.boat_id
  join users o on o.id = b.owner_id
  left join locks l on l.boat_id = b.id`;

function toBooking(r: Record<string, any>) {
  const active = r.status === 'active';
  const current = active || r.status === 'confirmed';
  return {
    id: r.id, boatId: r.boat_id, boatName: r.boat_name, place: r.place, photoId: r.photo_id,
    startsAt: r.starts_at, endsAt: r.ends_at, totalCents: r.total_cents, status: r.status,
    returnedAt: r.returned_at, reviewed: r.reviewed, alerts: r.alerts,
    homeLat: r.home_lat, homeLng: r.home_lng, radiusM: r.radius_m,
    ownerName: r.owner_name,
    // Yhteystiedot ja maksuohje kuuluvat vain varauksen osapuolille.
    ownerPhone: r.status === 'cancelled' ? null : r.owner_phone,
    paymentInfo: r.status === 'cancelled' ? null : r.payment_info,
    lock: current && r.lock_id ? { state: r.reported_state, desiredState: r.desired_state, battery: r.battery, seenAt: r.seen_at } : null,
    position: active && r.lat !== null ? { lat: r.lat, lng: r.lng } : null,
    demo: config.demo && active && r.simulated === true,
  };
}

/** Lukitsee varausrivin ja tarkistaa roolin. */
async function lockBooking(db: Db, id: number, userId: number, role: 'renter' | 'owner' | 'either') {
  // Lukkorivi varataan aina ensin, samassa järjestyksessä kuin ingestTelemetry, ettei synny lukkiutumaa.
  await db.query('select 1 from locks where boat_id = (select boat_id from bookings where id = $1) for update', [id]);
  await db.query('select 1 from bookings where id = $1 for no key update', [id]);
  const row = await one(db, `${BOOKING_SQL} where k.id = $1`, [id]);
  const allowed = row && ((role !== 'owner' && row.renter_id === userId) || (role !== 'renter' && row.owner_id === userId));
  if (!allowed) throw new HttpError(404, 'Varausta ei löytynyt.');
  return row;
}

async function notify(row: Record<string, any>): Promise<void> {
  publish('bookings', { bookingId: row.id }, [row.renter_id, row.owner_id]);
  await publishBoat(row.boat_id);
}

/** Samat säännöt uudelle varaukselle ja ajan vaihdolle. Palauttaa hinnan. */
async function checkTime(db: Db, boatId: number, userId: number, { startsAt, endsAt, expectedCents }: z.infer<typeof TimeInput>): Promise<number> {
  const length = endsAt.getTime() - startsAt.getTime();
  if (startsAt.getTime() < Date.now() - 10 * 60_000) throw new HttpError(400, 'Alkamisaika on jo mennyt.');
  if (startsAt.getTime() > Date.now() + 180 * 24 * HOUR) throw new HttpError(400, 'Voit varata enintään puoli vuotta eteenpäin.');
  if (length < HOUR) throw new HttpError(400, 'Lyhin vuokra-aika on yksi tunti.');
  if (length > MAX_BOOKING_DAYS * 24 * HOUR) throw new HttpError(400, `Pisin vuokra-aika on ${MAX_BOOKING_DAYS} vuorokautta.`);
  await db.query('select 1 from boats where id = $1 for share', [boatId]);
  const boat = await publicBoat(db, boatId, { from: startsAt, to: endsAt });
  if (!boat) throw new HttpError(404, 'Vene ei ole enää vuokrattavana.');
  if (boat.ownerId === userId) throw new HttpError(400, 'Et voi vuokrata omaa venettäsi.');
  if (boat.status === 'unavailable') throw new HttpError(409, 'Veneen lukkoon ei juuri nyt saada yhteyttä, joten sitä ei voi varata.');
  const cents = totalCents(boat, startsAt, endsAt);
  if (cents !== expectedCents) throw new HttpError(409, 'Hinta on muuttunut. Tarkista uusi hinta ja vahvista uudelleen.');
  if (boat.status === 'rented') throw new HttpError(409, 'Vene on jo varattu tuolle ajalle.');
  return cents;
}
/** Tietokannan esto osuu, jos kaksi varaa saman ajan samalla hetkellä. */
const overlap = (err: { constraint?: string }): never => {
  if (err?.constraint === 'bookings_no_overlap') throw new HttpError(409, 'Vene on jo varattu tuolle ajalle.');
  throw err;
};

const minutesSince = (at: Date | null) => (at ? (Date.now() - at.getTime()) / 60_000 : Infinity);

export function bookingRoutes(): Router {
  const r = Router();

  r.get('/bookings', async (req, res) => {
    const user = requireUser(req);
    const rows = await many(
      pool,
      `${BOOKING_SQL} where k.renter_id = $1
       order by k.status = 'active' desc, k.status = 'confirmed' desc,
         case when k.status = 'confirmed' then k.starts_at end, k.starts_at desc limit 100`,
      [user.id],
    );
    res.json({ bookings: rows.map(toBooking) });
  });

  r.get('/bookings/:id', async (req, res) => {
    const user = requireUser(req);
    const row = await one(pool, `${BOOKING_SQL} where k.id = $1 and k.renter_id = $2`, [idParam(req), user.id]);
    if (!row) throw new HttpError(404, 'Varausta ei löytynyt.');
    const track = row.status === 'active'
      ? await many(pool, `select lat, lng from (select id, lat, lng from positions where booking_id = $1 order by id desc limit 1000) t order by id`, [row.id])
      : [];
    res.json({ booking: toBooking(row), track });
  });

  r.post('/bookings', async (req, res) => {
    const user = requireUser(req);
    const { boatId, ...when } = parse(BookingInput, req.body);
    const booking = await tx(async (db) => {
      const cents = await checkTime(db, boatId, user.id, when);
      return one(
        db,
        `insert into bookings (boat_id, renter_id, starts_at, ends_at, total_cents) values ($1, $2, $3, $4, $5) returning id`,
        [boatId, user.id, when.startsAt, when.endsAt, cents],
      );
    }).catch(overlap);
    const row = await one(pool, `${BOOKING_SQL} where k.id = $1`, [booking!.id]);
    await notify(row!);
    res.status(201).json({ booking: toBooking(row!) });
  });

  /** Ajan vaihto. Vanha aika säilyy, jos uusi ei käy. */
  r.post('/bookings/:id/change', async (req, res) => {
    const user = requireUser(req);
    const when = parse(TimeInput, req.body);
    const row = await tx(async (db) => {
      const k = await lockBooking(db, idParam(req), user.id, 'renter');
      if (k.status !== 'confirmed') throw new HttpError(409, 'Vain alkamattoman varauksen aikaa voi vaihtaa.');
      // Oma vanha aika ei saa estää uutta, joten se vapautetaan tarkistuksen ajaksi. Virhe peruu kaiken.
      await db.query(`update bookings set status = 'cancelled' where id = $1`, [k.id]);
      const cents = await checkTime(db, k.boat_id, user.id, when);
      await db.query(`update bookings set status = 'confirmed', starts_at = $2, ends_at = $3, total_cents = $4 where id = $1`, [k.id, when.startsAt, when.endsAt, cents]);
      return k;
    }).catch(overlap);
    await notify(row);
    res.json({ ok: true });
  });

  r.post('/bookings/:id/unlock', async (req, res) => {
    const user = requireUser(req);
    const row = await tx(async (db) => {
      const k = await lockBooking(db, idParam(req), user.id, 'renter');
      if (k.status !== 'confirmed' && k.status !== 'active') throw new HttpError(409, 'Varaus ei ole enää voimassa.');
      if (minutesSince(k.seen_at) > LOCK_OFFLINE_MIN) throw new HttpError(409, 'Lukkoon ei saada yhteyttä. Soita omistajalle.');
      if (k.status === 'confirmed') {
        if (Date.now() < k.starts_at.getTime()) throw new HttpError(409, 'Lukko avautuu vasta, kun vuokra-aikasi alkaa.');
        if (Date.now() >= k.ends_at.getTime()) throw new HttpError(409, 'Vuokra-aika on jo päättynyt.');
        if (await one(db, `select 1 from bookings where boat_id = $1 and status = 'active'`, [k.boat_id])) {
          throw new HttpError(409, 'Edellinen vuokraaja ei ole vielä palauttanut venettä. Soita omistajalle.');
        }
        await db.query(`update bookings set status = 'active', unlocked_at = now() where id = $1`, [k.id]);
        await resolveAlerts(db, k.boat_id, ['moved', 'open']);
      }
      await setDesiredState(db, k.boat_id, 'unlocked');
      return k;
    });
    await notify(row);
    res.json({ ok: true });
  });

  /** Lukitus tauon ajaksi, esimerkiksi rantautuessa. Vuokraus jatkuu. */
  r.post('/bookings/:id/lock', async (req, res) => {
    const user = requireUser(req);
    const row = await tx(async (db) => {
      const k = await lockBooking(db, idParam(req), user.id, 'renter');
      if (k.status !== 'active') throw new HttpError(409, 'Vuokraus ei ole käynnissä.');
      await setDesiredState(db, k.boat_id, 'locked');
      return k;
    });
    await notify(row);
    res.json({ ok: true });
  });

  r.post('/bookings/:id/return', async (req, res) => {
    const user = requireUser(req);
    const row = await tx(async (db) => {
      const k = await lockBooking(db, idParam(req), user.id, 'either');
      if (k.status !== 'active') throw new HttpError(409, 'Vuokraus ei ole käynnissä.');
      // Omistaja voi päättää vuokrauksen aina, esimerkiksi jos lukon akku on loppunut.
      if (k.owner_id !== user.id) {
        if (k.lat === null || minutesSince(k.seen_at) > RETURN_FIX_MAX_MIN) {
          throw new HttpError(409, 'Lukon sijaintia ei saada juuri nyt. Yritä hetken päästä tai soita omistajalle.');
        }
        const away = distanceM({ lat: k.lat, lng: k.lng }, { lat: k.home_lat, lng: k.home_lng });
        if (away - (k.accuracy_m ?? 0) > RETURN_RADIUS_M) {
          throw new HttpError(409, `Vene on vielä ${Math.round(away / 10) * 10} metrin päässä kotirannasta. Palauta se lähtöpaikkaan.`);
        }
      }
      await db.query(`update bookings set status = 'completed', returned_at = now() where id = $1`, [k.id]);
      await setDesiredState(db, k.boat_id, 'locked');
      await resolveAlerts(db, k.boat_id, ['outside', 'late']);
      return k;
    });
    await notify(row);
    publish('alerts', { boatId: row.boat_id }, [row.owner_id, row.renter_id]);
    res.json({ ok: true });
  });

  r.post('/bookings/:id/cancel', async (req, res) => {
    const user = requireUser(req);
    const row = await tx(async (db) => {
      const k = await lockBooking(db, idParam(req), user.id, 'either');
      if (k.status !== 'confirmed') throw new HttpError(409, 'Vain alkamattoman varauksen voi perua.');
      await db.query(`update bookings set status = 'cancelled' where id = $1`, [k.id]);
      return k;
    });
    await notify(row);
    res.json({ ok: true });
  });

  r.post('/bookings/:id/review', async (req, res) => {
    const user = requireUser(req);
    const input = parse(ReviewInput, req.body);
    const row = await tx(async (db) => {
      const k = await lockBooking(db, idParam(req), user.id, 'renter');
      if (k.status !== 'completed') throw new HttpError(409, 'Voit arvioida veneen, kun olet palauttanut sen.');
      if (k.reviewed) throw new HttpError(409, 'Olet jo arvioinut tämän vuokrauksen.');
      await db.query('insert into reviews (booking_id, boat_id, rating, condition, comment) values ($1, $2, $3, $4, $5)', [
        k.id, k.boat_id, input.rating, input.condition, input.comment,
      ]);
      return k;
    });
    await notify(row);
    res.status(201).json({ ok: true });
  });

  if (config.demo) {
    r.post('/demo/bookings/:id/move', async (req, res) => {
      const user = requireUser(req);
      const { goal } = parse(z.object({ goal: z.enum(['lake', 'home', 'outside']) }), req.body);
      const row = await one(pool, `${BOOKING_SQL} where k.id = $1 and k.renter_id = $2 and k.status = 'active' and l.simulated`, [idParam(req), user.id]);
      if (!row) throw new HttpError(404, 'Varausta ei löytynyt.');
      setGoal(row.lock_id, goal);
      res.json({ ok: true });
    });
  }
  return r;
}
