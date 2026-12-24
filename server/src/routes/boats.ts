import { raw, Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import sharp from 'sharp';
import { z } from 'zod';
import { validHome } from '../../../shared/geo.ts';
import { requireUser, sha256 } from '../auth.ts';
import { publicBoat, publicBoats, publishBoat } from '../boats.ts';
import { config } from '../config.ts';
import { many, one, pool, tx } from '../db.ts';
import { HttpError, idParam, parse } from '../http.ts';
import { createLock } from '../locks/service.ts';

const MAX_PHOTOS = 8;

const Window = z.object({ from: z.coerce.date(), to: z.coerce.date() })
  .refine((w) => w.to > w.from, 'Päättymisajan pitää olla alkamisajan jälkeen.');

const BoatInput = z.object({
  name: z.string().trim().min(2, 'Anna veneelle nimi.').max(60),
  place: z.string().trim().min(2, 'Kerro, missä rannassa vene on.').max(80),
  description: z.string().trim().max(2000).default(''),
  seats: z.number().int().min(1).max(12),
  lengthCm: z.number().int().min(150).max(1200).nullable().default(null),
  lifeJackets: z.number().int().min(0).max(20).default(0),
  condition: z.number().int().min(1).max(5),
  conditionNote: z.string().trim().max(500).default(''),
  hourlyCents: z.number().int().min(0).max(100_000),
  dailyCents: z.number().int().min(0).max(1_000_000).nullable().default(null),
  paymentInfo: z.string().trim().max(300).default(''),
  homeLat: z.number().min(-90).max(90),
  homeLng: z.number().min(-180).max(180),
  radiusM: z.number().int().min(200).max(20_000),
  listed: z.boolean().default(true),
}).refine((b) => validHome({ lat: b.homeLat, lng: b.homeLng }), 'Valitse kotiranta Pyhäjärven rannalta. Palvelu toimii toistaiseksi vain siellä.');

const COLUMNS = {
  name: 'name', place: 'place', description: 'description', seats: 'seats', lengthCm: 'length_cm', lifeJackets: 'life_jackets',
  condition: 'condition', conditionNote: 'condition_note', hourlyCents: 'hourly_cents', dailyCents: 'daily_cents',
  paymentInfo: 'payment_info', homeLat: 'home_lat', homeLng: 'home_lng', radiusM: 'radius_m', listed: 'listed',
} as const;
const fields = Object.keys(COLUMNS) as (keyof typeof COLUMNS)[];

async function ownBoat(boatId: number, userId: number) {
  const boat = await one(pool, 'select * from boats where id = $1 and owner_id = $2', [boatId, userId]);
  if (!boat) throw new HttpError(404, 'Venettä ei löytynyt.');
  return boat;
}

export function boatRoutes(): Router {
  const r = Router();

  r.get('/boats', async (req, res) => {
    const window = req.query.from ? parse(Window, req.query) : undefined;
    res.json({ boats: await publicBoats(pool, window) });
  });

  r.get('/boats/:id', async (req, res) => {
    const id = idParam(req);
    const boat = await publicBoat(pool, id);
    if (!boat) throw new HttpError(404, 'Venettä ei löytynyt tai se ei ole enää vuokrattavana.');
    const [reviews, booked] = await Promise.all([
      many(
        pool,
        `select r.id, r.rating, r.condition, r.comment, r.created_at as "createdAt", split_part(u.name, ' ', 1) as author
         from reviews r join bookings k on k.id = r.booking_id join users u on u.id = k.renter_id
         where r.boat_id = $1 order by r.created_at desc limit 50`,
        [id],
      ),
      many(
        pool,
        `select starts_at as "from", ends_at as "to" from bookings
         where boat_id = $1 and status in ('confirmed', 'active') and ends_at > now() order by starts_at`,
        [id],
      ),
    ]);
    res.json({ boat, reviews, booked });
  });

  r.get('/photos/:id', async (req, res) => {
    const row = await one(pool, 'select data from boat_photos where id = $1', [idParam(req)]);
    if (!row) throw new HttpError(404, 'Kuvaa ei löytynyt.');
    res.set('Cache-Control', 'public, max-age=31536000, immutable').type('jpeg').send(row.data);
  });

  // ---- Omistajan toiminnot ----

  r.get('/my/boats', async (req, res) => {
    const user = requireUser(req);
    const [boats, bookings] = await Promise.all([
      many(
        pool,
        `select b.*, l.serial, l.simulated, l.reported_state, l.desired_state, l.battery, l.lat, l.lng, l.seen_at,
           (select coalesce(json_agg(p.id order by p.id), '[]') from boat_photos p where p.boat_id = b.id) as photo_ids,
           (select coalesce(json_agg(json_build_object('id', a.id, 'kind', a.kind, 'createdAt', a.created_at) order by a.id desc), '[]')
            from alerts a where a.boat_id = b.id and a.resolved_at is null) as alerts,
           (select o.status from lock_orders o where o.boat_id = b.id order by o.id desc limit 1) as order_status,
           (select json_build_object('count', count(*), 'cents', coalesce(sum(total_cents), 0))
            from bookings k where k.boat_id = b.id and k.status = 'completed') as completed
         from boats b left join locks l on l.boat_id = b.id where b.owner_id = $1 order by b.id`,
        [user.id],
      ),
      many(
        pool,
        `select k.id, k.boat_id, k.starts_at, k.ends_at, k.total_cents, k.status, u.name, u.phone
         from bookings k join boats b on b.id = k.boat_id join users u on u.id = k.renter_id
         where b.owner_id = $1 and k.status in ('confirmed', 'active') order by k.starts_at`,
        [user.id],
      ),
    ]);
    res.json({
      lockPriceCents: config.lockPriceCents,
      boats: boats.map((b) => ({
        ...Object.fromEntries(fields.map((f) => [f, b[COLUMNS[f]]])),
        id: b.id,
        photoIds: b.photo_ids,
        alerts: b.alerts,
        orderStatus: b.order_status,
        completed: b.completed,
        lock: b.serial === null ? null : {
          serial: b.serial, simulated: b.simulated, state: b.reported_state, desiredState: b.desired_state,
          battery: b.battery, lat: b.lat, lng: b.lng, seenAt: b.seen_at,
        },
        bookings: bookings.filter((k) => k.boat_id === b.id).map((k) => ({
          id: k.id, startsAt: k.starts_at, endsAt: k.ends_at, totalCents: k.total_cents, status: k.status,
          renterName: k.name, renterPhone: k.phone,
        })),
      })),
    });
  });

  r.post('/boats', async (req, res) => {
    const user = requireUser(req);
    const input = parse(BoatInput, req.body);
    const boat = await one(
      pool,
      `insert into boats (owner_id, ${fields.map((f) => COLUMNS[f]).join(', ')})
       values ($1, ${fields.map((_, i) => `$${i + 2}`).join(', ')}) returning id`,
      [user.id, ...fields.map((f) => input[f])],
    );
    res.status(201).json({ id: boat!.id });
  });

  r.put('/boats/:id', async (req, res) => {
    const user = requireUser(req);
    const boat = await ownBoat(idParam(req), user.id);
    const input = parse(BoatInput, req.body);
    const movedHome = input.homeLat !== boat.home_lat || input.homeLng !== boat.home_lng;
    if (movedHome || input.radiusM !== boat.radius_m) {
      const active = await one(pool, `select 1 from bookings where boat_id = $1 and status = 'active'`, [boat.id]);
      if (active) throw new HttpError(409, 'Kotirantaa ja aluetta ei voi muuttaa kesken vuokrauksen.');
    }
    await pool.query(
      `update boats set ${fields.map((f, i) => `${COLUMNS[f]} = $${i + 2}`).join(', ')} where id = $1`,
      [boat.id, ...fields.map((f) => input[f])],
    );
    await publishBoat(boat.id);
    res.json({ id: boat.id });
  });

  r.post('/boats/:id/photos', raw({ type: 'image/*', limit: '12mb' }), async (req, res) => {
    const user = requireUser(req);
    const boat = await ownBoat(idParam(req), user.id);
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new HttpError(400, 'Valitse kuvatiedosto.');
    // Uudelleenpakkaus pienentää kuvan ja poistaa metatiedot, kuten kuvauspaikan GPS-sijainnin.
    const data = await sharp(req.body, { limitInputPixels: 60_000_000 })
      .rotate().resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer()
      .catch(() => { throw new HttpError(400, 'Kuvaa ei voitu lukea. Kokeile JPG- tai PNG-kuvaa.'); });
    const photo = await tx(async (db) => {
      await db.query('select 1 from boats where id = $1 for update', [boat.id]);
      const { n } = (await one(db, 'select count(*)::int as n from boat_photos where boat_id = $1', [boat.id]))!;
      if (n >= MAX_PHOTOS) throw new HttpError(409, `Veneellä voi olla enintään ${MAX_PHOTOS} kuvaa.`);
      return one(db, 'insert into boat_photos (boat_id, data) values ($1, $2) returning id', [boat.id, data]);
    });
    await publishBoat(boat.id);
    res.status(201).json({ id: photo!.id });
  });

  r.delete('/boats/:id/photos/:photoId', async (req, res) => {
    const user = requireUser(req);
    const boat = await ownBoat(idParam(req), user.id);
    await pool.query('delete from boat_photos where id = $1 and boat_id = $2', [idParam(req, 'photoId'), boat.id]);
    await publishBoat(boat.id);
    res.status(204).end();
  });

  r.post('/boats/:id/lock-order', async (req, res) => {
    const user = requireUser(req);
    const boat = await ownBoat(idParam(req), user.id);
    const { address } = parse(z.object({ address: z.string().trim().min(8, 'Kirjoita toimitusosoite.').max(300) }), req.body);
    const result = await tx(async (db) => {
      await db.query('select 1 from boats where id = $1 for update', [boat.id]);
      if (await one(db, 'select 1 from locks where boat_id = $1', [boat.id])) throw new HttpError(409, 'Veneellä on jo lukko.');
      if (!config.demo && (await one(db, `select 1 from lock_orders where boat_id = $1 and status <> 'done'`, [boat.id]))) {
        throw new HttpError(409, 'Lukko on jo tilattu tälle veneelle.');
      }
      await db.query('insert into lock_orders (user_id, boat_id, address) values ($1, $2, $3)', [user.id, boat.id, address]);
      return config.demo ? createLock(db, { simulated: true }) : null;
    });
    res.status(201).json({ demoPairingCode: result?.pairingCode ?? null });
  });

  const pairLimiter = rateLimit({
    windowMs: 15 * 60_000, limit: 20, standardHeaders: true, legacyHeaders: false,
    message: { error: 'Liian monta yritystä. Odota vartti ja yritä uudelleen.' },
  });
  r.post('/boats/:id/lock', pairLimiter, async (req, res) => {
    const user = requireUser(req);
    const boat = await ownBoat(idParam(req), user.id);
    const { code } = parse(z.object({ code: z.string().max(40) }), req.body);
    const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
    await tx(async (db) => {
      await db.query('select 1 from boats where id = $1 for update', [boat.id]);
      if (await one(db, 'select 1 from locks where boat_id = $1', [boat.id])) throw new HttpError(409, 'Veneellä on jo lukko.');
      // Simuloitu lukko ilmoittautuu heti; oikea lukko tuo veneen kartalle ensimmäisellä yhteydellään.
      const lock = await one(
        db,
        `update locks set boat_id = $1, seen_at = case when simulated then now() end
         where pairing_code_hash = $2 and boat_id is null returning id`,
        [boat.id, sha256(`${clean.slice(0, 5)}-${clean.slice(5)}`)],
      );
      if (!lock) throw new HttpError(400, 'Koodi ei kelpaa. Tarkista koodi lukon pakkauksesta.');
      await db.query(`update lock_orders set status = 'done' where boat_id = $1`, [boat.id]);
    });
    await publishBoat(boat.id);
    res.status(201).json({ ok: true });
  });

  return r;
}
