// Demodata: npm run seed. Veneet, käyttäjät ja arvostelut ovat keksittyjä.
import sharp from 'sharp';
import { boatSvg, LOOKS } from '../../shared/boatSvg.ts';
import { BOATS, PAYMENT_INFO, PEOPLE } from '../../shared/demoData.ts';
import { HOUR, totalCents } from '../../shared/pricing.ts';
import { hashPassword } from './auth.ts';
import { config } from './config.ts';
import { migrate, one, pool, tx } from './db.ts';
import { createLock } from './locks/service.ts';

if (config.production && !config.demo) {
  console.error('Demodataa ei lisätä tuotantoon: demotilien salasana on julkinen.');
  process.exit(1);
}
await migrate();
if (await one(pool, `select 1 from users where email = 'omistaja@venho.example'`)) {
  console.log('Demodata on jo lisätty.');
  process.exit(0);
}

const password = await hashPassword('demosalasana');
const photos = await Promise.all(BOATS.map((_, i) =>
  sharp(Buffer.from(boatSvg(LOOKS[i % LOOKS.length]!, [-24, 18, -38, 30, -12][i % 5]))).resize(1200, 780).jpeg({ quality: 82 }).toBuffer()));

await tx(async (db) => {
  const ids: number[] = [];
  for (const [email, name] of PEOPLE) {
    const row = await one(db, 'insert into users (email, name, password_hash) values ($1, $2, $3) returning id', [email, name, password]);
    ids.push(row!.id);
  }
  for (const [i, b] of BOATS.entries()) {
    const boat = await one(
      db,
      `insert into boats (owner_id, name, place, description, seats, length_cm, life_jackets, condition, condition_note,
         hourly_cents, daily_cents, payment_info, home_lat, home_lng, radius_m)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) returning id`,
      [ids[b.owner], b.name, b.place, b.text, b.seats, b.length, b.jackets, b.condition, b.note, b.hourly, b.daily,
        PAYMENT_INFO, b.lat, b.lng, b.radius],
    );
    await db.query('insert into boat_photos (boat_id, data) values ($1, $2)', [boat!.id, photos[i]]);
    const lock = await createLock(db, { simulated: true });
    await db.query('update locks set boat_id = $1, seen_at = now(), lat = $2, lng = $3, accuracy_m = 5, battery = $4 where id = $5', [boat!.id, b.lat, b.lng, 96 - i * 5, lock.id]);
    for (const [j, [rater, rating, condition, comment]] of b.reviews.entries()) {
      const start = new Date(Date.now() - (6 + j * 9 + i) * 24 * HOUR);
      const end = new Date(start.getTime() + 3 * HOUR);
      const k = await one(
        db,
        `insert into bookings (boat_id, renter_id, starts_at, ends_at, total_cents, status, unlocked_at, returned_at, created_at)
         values ($1, $2, $3, $4, $5, 'completed', $3, $4, $3) returning id`,
        [boat!.id, ids[rater], start, end, totalCents({ hourlyCents: b.hourly, dailyCents: b.daily }, start, end)],
      );
      await db.query('insert into reviews (booking_id, boat_id, rating, condition, comment, created_at) values ($1, $2, $3, $4, $5, $6)', [k!.id, boat!.id, rating, condition, comment, end]);
    }
  }
});
console.log('Demodata lisätty. Kirjaudu: vuokraaja@venho.example tai omistaja@venho.example, salasana demosalasana.');
await pool.end();
