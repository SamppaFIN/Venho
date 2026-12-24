import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { endSession, hashPassword, startSession, verifyPassword } from '../auth.ts';
import { config } from '../config.ts';
import { one, pool } from '../db.ts';
import { HttpError, parse } from '../http.ts';

const email = z.string().trim().toLowerCase().pipe(z.email('Tarkista sähköpostiosoite.'));
const Register = z.object({
  email,
  name: z.string().trim().min(2, 'Kirjoita nimesi.').max(80),
  phone: z.string().trim().regex(/^\+?[\d\s-]{6,20}$/, 'Tarkista puhelinnumero.'),
  password: z.string().min(10, 'Salasanassa pitää olla vähintään 10 merkkiä.').max(200),
});
const Login = z.object({ email, password: z.string().max(200) });

// Tuntemattomallakin sähköpostilla lasketaan tiiviste, ettei vastausaika paljasta olemassa olevia tilejä.
const dummyHash = await hashPassword('olematon-kayttaja');

export function authRoutes(limits: { login: number }): Router {
  const r = Router();
  const limiter = rateLimit({
    windowMs: 15 * 60_000, limit: limits.login, standardHeaders: true, legacyHeaders: false,
    message: { error: 'Liian monta yritystä. Odota vartti ja yritä uudelleen.' },
  });

  r.get('/me', (req, res) => void res.json({ user: req.user ?? null, demo: config.demo }));

  r.post('/register', limiter, async (req, res) => {
    const input = parse(Register, req.body);
    const hash = await hashPassword(input.password);
    const user = await one(
      pool,
      `insert into users (email, name, phone, password_hash) values ($1, $2, $3, $4)
       on conflict (lower(email)) do nothing returning id, email, name, phone`,
      [input.email, input.name, input.phone, hash],
    );
    if (!user) throw new HttpError(409, 'Tällä sähköpostilla on jo tili. Kirjaudu sisään.');
    await startSession(pool, res, user.id);
    res.status(201).json({ user });
  });

  r.post('/login', limiter, async (req, res) => {
    const input = parse(Login, req.body);
    const row = await one(pool, 'select * from users where lower(email) = $1', [input.email]);
    const ok = await verifyPassword(input.password, row?.password_hash ?? dummyHash);
    if (!row || !ok) throw new HttpError(401, 'Sähköposti tai salasana ei täsmää.');
    await startSession(pool, res, row.id);
    res.json({ user: { id: row.id, email: row.email, name: row.name, phone: row.phone } });
  });

  r.post('/logout', async (req, res) => {
    await endSession(req, res);
    res.status(204).end();
  });
  return r;
}
