import { LOCK_OFFLINE_MIN } from './config.ts';
import { many, pool, type Db } from './db.ts';
import { publish } from './events.ts';

export interface Window { from: Date; to: Date }

/**
 * Julkinen venenäkymä. Vuokralla olevan tai luvatta liikkuvan veneen elävää sijaintia
 * ei näytetä muille: silloin kartalla on kotiranta. Reitti näkyy vain vuokraajalle ja omistajalle.
 */
const PUBLIC_SQL = `
  select b.*, split_part(u.name, ' ', 1) as owner_name, l.lat, l.lng,
    l.seen_at > now() - interval '${LOCK_OFFLINE_MIN} minutes' as online,
    exists (select 1 from bookings k where k.boat_id = b.id and (
      (k.status in ('confirmed', 'active') and tstzrange(k.starts_at, k.ends_at) && tstzrange($1, $2, case when $1::timestamptz = $2 then '[]' else '[)' end))
      or (k.status = 'active' and k.ends_at <= $1 and $1::timestamptz < now() + interval '1 hour')
    )) as booked,
    exists (select 1 from bookings k where k.boat_id = b.id and k.status = 'active') as out_now,
    exists (select 1 from alerts a where a.boat_id = b.id and a.kind = 'moved' and a.resolved_at is null) as moved,
    (select coalesce(json_agg(p.id order by p.id), '[]') from boat_photos p where p.boat_id = b.id) as photo_ids,
    r.rating, r.renter_condition, r.review_count
  from boats b
  join users u on u.id = b.owner_id
  join locks l on l.boat_id = b.id
  cross join lateral (
    select round(avg(rating), 1)::float as rating, round(avg(condition), 1)::float as renter_condition,
      count(*)::int as review_count
    from reviews where boat_id = b.id
  ) r
  where b.listed and l.seen_at is not null`;

function toPublic(r: Record<string, any>) {
  const live = !r.out_now && !r.moved && r.lat !== null;
  return {
    id: r.id as number,
    ownerId: r.owner_id as number,
    ownerName: r.owner_name as string,
    name: r.name as string,
    place: r.place as string,
    description: r.description as string,
    lat: (live ? r.lat : r.home_lat) as number,
    lng: (live ? r.lng : r.home_lng) as number,
    homeLat: r.home_lat as number,
    homeLng: r.home_lng as number,
    radiusM: r.radius_m as number,
    status: (r.booked ? 'rented' : !r.online || r.moved ? 'unavailable' : 'available') as 'available' | 'rented' | 'unavailable',
    seats: r.seats as number,
    lengthCm: r.length_cm as number | null,
    lifeJackets: r.life_jackets as number,
    condition: r.condition as number,
    conditionNote: r.condition_note as string,
    hourlyCents: r.hourly_cents as number,
    dailyCents: r.daily_cents as number | null,
    photoIds: r.photo_ids as number[],
    rating: r.rating as number | null,
    renterCondition: r.renter_condition as number | null,
    reviewCount: r.review_count as number,
  };
}
export type PublicBoat = ReturnType<typeof toPublic>;

const now = (): Window => ({ from: new Date(), to: new Date() });

export async function publicBoats(db: Db, window: Window = now()): Promise<PublicBoat[]> {
  return (await many(db, `${PUBLIC_SQL} order by b.id`, [window.from, window.to])).map(toPublic);
}

export async function publicBoat(db: Db, id: number, window: Window = now()): Promise<PublicBoat | undefined> {
  const row = (await many(db, `${PUBLIC_SQL} and b.id = $3`, [window.from, window.to, id]))[0];
  return row && toPublic(row);
}

/** Kertoo kaikille avoinna oleville kartoille, että veneen tiedot muuttuivat. */
export async function publishBoat(id: number): Promise<void> {
  const boat = await publicBoat(pool, id);
  publish('boat', { id, boat: boat ?? null });
}
