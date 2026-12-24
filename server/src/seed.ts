// Demodata: npm run seed. Veneet, käyttäjät ja arvostelut ovat keksittyjä.
import sharp from 'sharp';
import { boatSvg, LOOKS } from '../../shared/boatSvg.ts';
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
const people = [
  ['omistaja@venho.example', 'Aino Demola'], ['eero@venho.example', 'Eero Demola'], ['helmi@venho.example', 'Helmi Demola'],
  ['vuokraaja@venho.example', 'Veera Demola'], ['onni@venho.example', 'Onni Demola'], ['sanni@venho.example', 'Sanni Demola'],
] as const;

type Review = [rater: number, rating: number, condition: number, comment: string];
interface Seed {
  owner: number; name: string; place: string; lat: number; lng: number; seats: number; length: number; jackets: number;
  condition: number; note: string; hourly: number; daily: number | null; radius: number; text: string; reviews: Review[];
}
const boats: Seed[] = [
  { owner: 0, name: 'Tyyni', place: 'Eteläpuisto', lat: 61.4896, lng: 23.75319, seats: 4, length: 480, jackets: 4, condition: 5, note: 'Lakattu keväällä, uudet hankaimet.', hourly: 900, daily: 3500, radius: 2500, text: 'Limisaumainen puuvene, joka kulkee suoraan ja kevyesti. Vene on laiturin eteläpäässä.', reviews: [[3, 5, 5, 'Kulkee kuin ajatus. Airot olivat juuri oikean mittaiset.'], [4, 5, 5, 'Siisti vene ja helppo löytää laiturista.'], [5, 4, 5, 'Hieno vene. Vastatuulessa sai tehdä töitä.']] },
  { owner: 1, name: 'Ahti', place: 'Rosendahl', lat: 61.49005, lng: 23.73071, seats: 3, length: 420, jackets: 3, condition: 3, note: 'Naarmuja keulassa, pohja ehjä.', hourly: 500, daily: 2000, radius: 2000, text: 'Kevyt lasikuituvene lyhyille retkille Pyynikin rantaan.', reviews: [[4, 4, 3, 'Hintaansa nähden oikein hyvä.'], [5, 4, 4, 'Kuivana pysyi. Istuintyyny kannattaa ottaa mukaan.']] },
  { owner: 0, name: 'Vellamo', place: 'Hatanpään arboretum', lat: 61.48329, lng: 23.74773, seats: 5, length: 520, jackets: 5, condition: 4, note: 'Hyvä kunto, maali kulunut penkeistä.', hourly: 1000, daily: 3800, radius: 3000, text: 'Tilava perhevene. Kaksi airoparia, joten kaksi voi soutaa yhtä aikaa.', reviews: [[3, 5, 4, 'Koko perhe mahtui mukaan eväiden kanssa.']] },
  { owner: 2, name: 'Pikku-Masa', place: 'Härmälänsaari', lat: 61.47589, lng: 23.72972, seats: 2, length: 360, jackets: 2, condition: 3, note: 'Vanha mutta tiivis.', hourly: 400, daily: 1500, radius: 1500, text: 'Pieni ja ketterä vene kahdelle. Sopii kalaan kaislikon reunaan.', reviews: [[4, 4, 3, 'Ahven söi heti lahden suulla.'], [3, 3, 2, 'Toinen hankain vähän löysä, muuten kelpo vene.']] },
  { owner: 1, name: 'Terva', place: 'Loukonlahti, Pirkkala', lat: 61.47451, lng: 23.68059, seats: 4, length: 510, jackets: 4, condition: 5, note: 'Tervattu toukokuussa.', hourly: 1200, daily: 4500, radius: 2500, text: 'Perinteinen tervattu puuvene. Viikinsaari näkyy suoraan lahden suulta.', reviews: [[5, 5, 5, 'Tuoksuu terva, ja vene on kaunis kuin mikä.'], [3, 5, 5, 'Kesän paras ilta.']] },
  { owner: 2, name: 'Kaisla', place: 'Hyhkynlahti', lat: 61.49841, lng: 23.69602, seats: 3, length: 430, jackets: 3, condition: 4, note: 'Hyvä käyttövene.', hourly: 600, daily: 2400, radius: 1800, text: 'Vakaa vene rauhallisessa lahdessa. Hyvä ensikertalaiselle.', reviews: [[4, 5, 4, 'Helppo ja vakaa, lapsetkin uskalsivat soutaa.']] },
  { owner: 0, name: 'Aallotar', place: 'Naistenmatka, Pirkkala', lat: 61.46939, lng: 23.64708, seats: 4, length: 460, jackets: 4, condition: 4, note: 'Uudet airot tänä vuonna.', hourly: 800, daily: 3000, radius: 2200, text: 'Lasikuituinen soutuvene uimarannan vieressä.', reviews: [] },
  { owner: 1, name: 'Särki', place: 'Villilänniemi', lat: 61.49187, lng: 23.62412, seats: 3, length: 410, jackets: 2, condition: 2, note: 'Kulunut, penkissä halkeama. Vesitiivis.', hourly: 300, daily: 1000, radius: 1500, text: 'Halpa työjuhta kalareissuille. Tuo tyyny mukaan.', reviews: [[5, 3, 2, 'Sai mitä lupasi: ruma mutta kelluu.']] },
  { owner: 2, name: 'Kuutti', place: 'Laukontori', lat: 61.49361, lng: 23.75895, seats: 4, length: 450, jackets: 4, condition: 4, note: 'Siisti, pesty viikoittain.', hourly: 1100, daily: 4000, radius: 2000, text: 'Keskustan rannasta suoraan vesille.', reviews: [[3, 4, 4, 'Kätevä lähtöpaikka, vähän ruuhkaa laiturissa.'], [4, 5, 4, 'Tästä pääsee kahvilta suoraan soutamaan.']] },
  { owner: 1, name: 'Tuulikki', place: 'Reipinranta, Pirkkala', lat: 61.44924, lng: 23.55105, seats: 5, length: 540, jackets: 5, condition: 4, note: 'Hyvä kunto.', hourly: 700, daily: 2600, radius: 3000, text: 'Iso vene Pyhäjärven rauhallisemmassa päässä, paljon saaria lähellä.', reviews: [[5, 5, 4, 'Saarten välissä voisi soutaa koko päivän.']] },
];

const photos = await Promise.all(boats.map((_, i) =>
  sharp(Buffer.from(boatSvg(LOOKS[i % LOOKS.length]!, [-24, 18, -38, 30, -12][i % 5]))).resize(1200, 780).jpeg({ quality: 82 }).toBuffer()));

await tx(async (db) => {
  const ids: number[] = [];
  for (const [i, [email, name]] of people.entries()) {
    const row = await one(db, 'insert into users (email, name, phone, password_hash) values ($1, $2, $3, $4) returning id', [email, name, `040 000 00${10 + i}`, password]);
    ids.push(row!.id);
  }
  for (const [i, b] of boats.entries()) {
    const boat = await one(
      db,
      `insert into boats (owner_id, name, place, description, seats, length_cm, life_jackets, condition, condition_note,
         hourly_cents, daily_cents, payment_info, home_lat, home_lng, radius_m)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) returning id`,
      [ids[b.owner], b.name, b.place, b.text, b.seats, b.length, b.jackets, b.condition, b.note, b.hourly, b.daily,
        `Maksu omistajalle palautuksen yhteydessä, esimerkiksi MobilePay 040 000 00${10 + b.owner}.`, b.lat, b.lng, b.radius],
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
