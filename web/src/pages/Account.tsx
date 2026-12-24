import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { api, DEMO_SITE } from '../api.ts';
import { useAction, useEnter, useMe, type Asked } from '../state.tsx';
import { Field } from '../ui.tsx';

export function Account() {
  const { user, demo, ready } = useMe();
  const queries = useQueryClient();
  const navigate = useNavigate();
  const { next = '/', book } = (useLocation().state ?? {}) as { next?: string; book?: Asked };
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [f, setF] = useState({ email: '', password: '', name: '', phone: '' });
  const [run, busy] = useAction();
  const text = (key: keyof typeof f) => ({ value: f[key], onChange: (e: { target: { value: string } }) => setF({ ...f, [key]: e.target.value }) });

  const login = useEnter();
  const enter = (path: string, body: object, to = next) => run(async () => {
    await login(path, body);
    navigate(to, { replace: true, state: book && to === next ? { book } : null });
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void enter(`/auth/${mode}`, mode === 'login' ? { email: f.email, password: f.password } : f);
  };
  const logout = () => run(async () => {
    await api('POST', '/auth/logout');
    queries.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
    queries.setQueryData(['me'], { user: null, demo });
  });

  if (!ready) return null;
  if (DEMO_SITE) {
    const renter = user?.email === 'vuokraaja@venho.example';
    const persona = (label: string, text: string, mine: boolean, go: () => void) => (
      <section className="persona">
        <h2>{label}</h2>
        <p>{text}</p>
        <button className={mine ? 'btn' : 'btn primary'} disabled={busy} onClick={go}>
          {mine ? 'Jatka' : 'Kokeile'}
        </button>
      </section>
    );
    return (
      <main className="page narrow">
        <h1>{user ? `Käytät demoa: ${user.name.split(' ')[0]}` : 'Valitse, kenenä kokeilet'}</h1>
        {persona('Vuokraaja Veera', 'Varaa vene, avaa lukko ja seuraa venettä kartalla.', renter, () => enter('/auth/login', { email: 'vuokraaja@venho.example' }, next.startsWith('/omat') ? '/' : next))}
        {persona('Omistaja', 'Ilmoita vene, liitä lukko ja näe hälytykset.', !!user && !renter, () => enter('/demo/owner', {}, '/omat'))}
        <p className="hint">Voit vaihtaa roolia kesken vuokrauksen. Tiedot pysyvät vain tässä välilehdessä.</p>
        <button className="link" disabled={busy} onClick={() => run(async () => { await api('POST', '/demo/reset'); await queries.invalidateQueries(); }, 'Demo alkaa alusta')}>Aloita demo alusta</button>
      </main>
    );
  }
  if (user) {
    return (
      <main className="page narrow">
        <h1>{user.name}</h1>
        <p>{user.email}<br />{user.phone}</p>
        <button className="btn" disabled={busy} onClick={logout}>Kirjaudu ulos</button>
      </main>
    );
  }
  return (
    <main className="page narrow">
      <h1>{mode === 'login' ? 'Kirjaudu sisään' : 'Luo tili'}</h1>
      <form onSubmit={submit}>
        {mode === 'register' && (
          <>
            <Field label="Nimi"><input required minLength={2} autoComplete="name" {...text('name')} /></Field>
            <Field label="Puhelin" hint="Näkyy vain varauksen toiselle osapuolelle."><input required type="tel" autoComplete="tel" {...text('phone')} /></Field>
          </>
        )}
        <Field label="Sähköposti"><input required type="email" autoComplete="email" {...text('email')} /></Field>
        <Field label="Salasana" {...(mode === 'register' ? { hint: 'Vähintään 10 merkkiä' } : {})}>
          <input required type="password" minLength={mode === 'register' ? 10 : 1} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} {...text('password')} />
        </Field>
        <button className="btn primary wide" disabled={busy}>{mode === 'login' ? 'Kirjaudu' : 'Luo tili'}</button>
      </form>
      <button className="link" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>{mode === 'login' ? 'Ei vielä tiliä? Luo tili' : 'Onko sinulla jo tili? Kirjaudu'}</button>
      {demo && (
        <section className="demo">
          <p>Demo: kokeile valmiilla tilillä.</p>
          <button className="btn small" disabled={busy} onClick={() => enter('/auth/login', { email: 'vuokraaja@venho.example', password: 'demosalasana' })}>Vuokraaja Veera</button>
          <button className="btn small" disabled={busy} onClick={() => enter('/auth/login', { email: 'omistaja@venho.example', password: 'demosalasana' }, '/omat')}>Omistaja Aino</button>
        </section>
      )}
    </main>
  );
}
