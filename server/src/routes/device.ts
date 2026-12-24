import { Router } from 'express';
import { z } from 'zod';
import { HttpError, parse } from '../http.ts';
import { ingestTelemetry, lockByDeviceKey } from '../locks/service.ts';

const TelemetryInput = z.object({
  state: z.enum(['locked', 'unlocked']),
  battery: z.number().int().min(0).max(100).optional(),
  fix: z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    accuracyM: z.number().min(0).max(5000),
  }).optional(),
});

/** GPS-lukkojen rajapinta: lukko ilmoittaa tilansa ja saa vastauksena tilan, johon sen pitää siirtyä. */
export function deviceRoutes(): Router {
  const r = Router();
  r.post('/telemetry', async (req, res) => {
    const key = /^Bearer (\S{20,100})$/.exec(req.headers.authorization ?? '')?.[1];
    const lock = key && (await lockByDeviceKey(key));
    if (!lock) throw new HttpError(401, 'Tuntematon laite.');
    res.json(await ingestTelemetry(lock.id, parse(TelemetryInput, req.body)));
  });
  return r;
}
