import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import compression from 'compression';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { loadUser } from './auth.ts';
import { config } from './config.ts';
import { pool } from './db.ts';
import { openStream } from './events.ts';
import { errorHandler, HttpError } from './http.ts';
import { authRoutes } from './routes/auth.ts';
import { boatRoutes } from './routes/boats.ts';
import { bookingRoutes } from './routes/bookings.ts';
import { deviceRoutes } from './routes/device.ts';
import { currentWind } from './wind.ts';

export function createApp(options = { loginLimit: 20 }): Express {
  const app = express();
  app.set('trust proxy', config.trustProxy);
  app.use(helmet({
    // OpenStreetMapin karttapalvelin edellyttää, että pyynnöistä näkee sivuston osoitteen.
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    contentSecurityPolicy: {
      directives: {
        imgSrc: ["'self'", 'data:', 'blob:', config.tileOrigin],
        styleSrc: ["'self'", "'unsafe-inline'"],
        ...(config.production ? {} : { upgradeInsecureRequests: null }),
      },
    },
  }));

  app.get('/api/health', async (_req, res) => {
    await pool.query('select 1');
    res.json({ ok: true });
  });
  app.use('/api/device', express.json({ limit: '10kb' }), deviceRoutes());

  const api = express.Router();
  api.use(express.json({ limit: '50kb' }), loadUser);
  api.get('/stream', openStream);
  api.get('/wind', async (_req, res) => void res.json({ hours: await currentWind() }));
  api.use('/auth', authRoutes({ login: options.loginLimit }));
  api.use(boatRoutes());
  api.use(bookingRoutes());
  api.use(() => { throw new HttpError(404, 'Ei löytynyt.'); });
  app.use('/api', api);

  const web = fileURLToPath(new URL('../../web/dist/', import.meta.url));
  if (existsSync(web)) {
    // Vain staattisille tiedostoille: pakkaus puskuroisi tapahtumavirran viestit.
    app.use(compression());
    app.use(express.static(web, {
      setHeaders: (res, path) => {
        if (path.includes('/assets/')) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }));
    app.get('/{*path}', (_req, res) => res.sendFile('index.html', { root: web }));
  }
  app.use(errorHandler);
  return app;
}
