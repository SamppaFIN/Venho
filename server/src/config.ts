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

export * from '../../shared/rules.ts';
