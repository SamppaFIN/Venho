import './env.ts';

const env = process.env;

export const config = {
  port: Number(env.PORT ?? 3000),
  databaseUrl: env.DATABASE_URL ?? 'postgres://venho:venho@localhost:5432/venho',
  production: env.NODE_ENV === 'production',
  /** Demotila: lukkotilaus antaa heti simuloidun lukon, ja simuloidut veneet liikkuvat. */
  demo: env.DEMO_MODE === 'true',
  /** Montako käänteistä välityspalvelinta sovelluksen edessä on (pyyntörajoitusta varten). */
  trustProxy: Number(env.TRUST_PROXY ?? 0),
  /** Lukon myyntihinta sentteinä. Tyhjä = hinta vahvistetaan tilaajalle erikseen. */
  lockPriceCents: env.LOCK_PRICE_CENTS ? Number(env.LOCK_PRICE_CENTS) : null,
  tileOrigin: env.TILE_ORIGIN ?? 'https://tile.openstreetmap.org',
};

/** Lukko katsotaan tavoittamattomaksi, jos se ei ole ilmoittautunut tässä ajassa. */
export const LOCK_OFFLINE_MIN = 60;
/** Palautus vaatii tuoreen sijainnin ja veneen kotirannassa. */
export const RETURN_FIX_MAX_MIN = 10;
export const RETURN_RADIUS_M = 100;
/** Lukittu vene, joka on näin kaukana kotirannasta ilman vuokrausta, on luvatta liikkeellä. */
export const MOVED_RADIUS_M = 150;
/** Vuokraajien reittipisteet poistetaan tämän ajan jälkeen. */
export const TRACK_RETENTION_DAYS = 30;
