import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { distanceM } from '../../../shared/geo.ts';
import { api, type Booking, type BookingDetails } from '../api.ts';
import { ALERT, cap, CONDITION, euros, meters, range, span, time } from '../format.ts';
import { useScene } from '../shell.tsx';
import { useAction, useNow } from '../state.tsx';
import { Score } from '../ui.tsx';

export function BookingPage() {
  const id = Number(useParams().id);
  const queries = useQueryClient();
  const now = useNow(5000);
  const [run, busy] = useAction();
  const { data, error } = useQuery({ queryKey: ['booking', id], queryFn: () => api<BookingDetails>('GET', `/bookings/${id}`) });
  const k = data?.booking;
  const home = k && { lat: k.homeLat, lng: k.homeLng };
  useScene(
    k && home ? {
      area: { ...home, radiusM: k.radiusM },
      ...(k.position ? { live: [{ ...k.position, id: k.boatId, name: k.boatName, alarm: k.alerts.includes('outside') }], track: data.track } : {}),
      focus: { key: `booking-${id}`, points: [home], radiusM: k.radiusM },
    } : {},
    [data],
  );
  if (error) return <><Link to="/varaukset" className="back">← Varaukset</Link><p className="error">{error.message}</p></>;
  if (!k || !home) return <p className="muted">Haetaan varausta…</p>;

  const refresh = () => Promise.all(['booking', 'bookings', 'boats', 'boat'].map((key) => queries.invalidateQueries({ queryKey: [key] })));
  const act = async (what: string, done?: string) => { await run(() => api('POST', `/bookings/${id}/${what}`), done); await refresh(); };
  const started = now >= new Date(k.startsAt).getTime();
  const left = new Date(k.endsAt).getTime() - now;
  const away = k.position ? distanceM(k.position, home) : null;

  return (
    <>
      <Link to="/varaukset" className="back">← Varaukset</Link>
      <h1>{k.boatName}</h1>
      <p className="muted">{k.place} · {range(k.startsAt, k.endsAt)}</p>
      {k.alerts.map((a) => <p key={a} className="alarm" role="alert">{ALERT[a]}. {a === 'outside' ? 'Käänny takaisin. Omistaja näkee veneen sijainnin.' : 'Palauta vene tai soita omistajalle.'}</p>)}

      {k.status === 'confirmed' && (
        <section className="lock-box">
          <p className="lock-state">{started ? 'Vene on valmiina' : `Alkaa ${span(new Date(k.startsAt).getTime() - now)} päästä`}</p>
          <p>{started ? 'Avaa lukko, kun olet veneen vieressä.' : `Lukko avautuu puhelimella klo ${time(k.startsAt)} alkaen.`}</p>
          <button className="btn primary wide" disabled={!started || busy} onClick={() => act('unlock')}>Avaa lukko</button>
          <button className="btn wide" disabled={busy} onClick={() => confirm('Perutaanko varaus?') && act('cancel', 'Varaus peruttu')}>Peru varaus</button>
        </section>
      )}

      {k.status === 'active' && k.lock && <Active k={k} left={left} away={away} busy={busy} act={act} />}

      {k.status === 'completed' && (
        <>
          <p className="done">Vene palautettu{k.returnedAt && ` klo ${time(k.returnedAt)}`}. Kiitos!</p>
          {k.reviewed ? <p className="muted">Olet arvioinut tämän vuokrauksen.</p> : <ReviewForm id={id} onDone={refresh} />}
        </>
      )}
      {k.status === 'cancelled' && <p>Varaus on peruttu. <Link to="/">Etsi toinen vene</Link></p>}
      {k.status === 'expired' && <p>Vuokra-aika päättyi, eikä venettä otettu käyttöön.</p>}

      {k.paymentInfo !== null && (
        <>
          <h2>Maksu</h2>
          <p><strong>{euros(k.totalCents)}</strong> suoraan omistajalle.</p>
          <p>{k.paymentInfo || 'Sovi maksutavasta omistajan kanssa.'}</p>
          <h2>Omistaja</h2>
          <p>{k.ownerName}{k.ownerPhone && <>, <a href={`tel:${k.ownerPhone.replace(/[^\d+]/g, '')}`}>{k.ownerPhone}</a></>}</p>
        </>
      )}
      <p><Link to={`/vene/${k.boatId}`}>Näytä veneen tiedot</Link></p>
    </>
  );
}

function Active({ k, left, away, busy, act }: { k: Booking; left: number; away: number | null; busy: boolean; act: (what: string, done?: string) => Promise<void> }) {
  const lock = k.lock!;
  const [run, moving] = useAction();
  const waiting = lock.state !== lock.desiredState;
  const open = lock.desiredState === 'unlocked';
  const atHome = away !== null && away <= 100;
  const move = (goal: string, text: string) => run(() => api('POST', `/demo/bookings/${k.id}/move`, { goal }), text);
  return (
    <section className={`lock-box ${waiting ? 'waiting' : lock.state}`}>
      <p className="lock-state" aria-live="polite">{waiting ? (open ? 'Lukko avautuu…' : 'Lukko sulkeutuu…') : lock.state === 'unlocked' ? 'Lukko on auki' : 'Lukko on kiinni'}</p>
      <dl className="specs">
        <div><dt>{left >= 0 ? 'Aikaa jäljellä' : 'Myöhässä'}</dt><dd>{span(Math.abs(left))}</dd></div>
        <div><dt>Kotirantaan</dt><dd>{away === null ? '–' : meters(away)}</dd></div>
        <div><dt>Lukon akku</dt><dd>{lock.battery === null ? '–' : `${lock.battery} %`}</dd></div>
      </dl>
      <button className={atHome ? 'btn primary wide' : 'btn wide'} disabled={busy} onClick={() => act('return', 'Vene palautettu')}>Palauta vene</button>
      <button className="btn wide" disabled={busy || waiting} onClick={() => act(open ? 'lock' : 'unlock')}>{open ? 'Lukitse tauon ajaksi' : 'Avaa lukko'}</button>
      <p className="hint">{atHome ? 'Olet kotirannassa. Kiinnitä vene ja lukko, ja paina sitten Palauta vene.' : 'Palautus onnistuu, kun vene on alle 100 metrin päässä kotirannasta.'}</p>
      {k.demo && (
        <div className="demo">
          <p>Demo: vene liikkuu itsestään nopeutettuna. Ohjaa sitä tästä.</p>
          <button className="btn small" disabled={moving} onClick={() => move('home', 'Vene palaa kotirantaan')}>Palaa rantaan</button>
          <button className="btn small" disabled={moving} onClick={() => move('outside', 'Vene lähtee alueen ulkopuolelle')}>Poistu alueelta</button>
          <button className="btn small" disabled={moving} onClick={() => move('lake', 'Vene soutelee alueella')}>Soutele</button>
        </div>
      )}
    </section>
  );
}

function ReviewForm({ id, onDone }: { id: number; onDone: () => Promise<unknown> }) {
  const [rating, setRating] = useState(0);
  const [condition, setCondition] = useState(0);
  const [comment, setComment] = useState('');
  const [run, busy] = useAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await run(() => api('POST', `/bookings/${id}/review`, { rating, condition, comment }), 'Arvostelu julkaistu')) await onDone();
  };
  return (
    <form onSubmit={submit}>
      <h2>Millainen vene oli?</h2>
      <Score label="Arvosana" value={rating} onChange={setRating} />
      <Score label="Veneen kunto" value={condition} onChange={setCondition} words={CONDITION} />
      <label className="field"><span>Arvostelu (ei pakollinen)</span><textarea rows={4} maxLength={1500} value={comment} onChange={(e) => setComment(e.target.value)} /></label>
      <button className="btn primary" disabled={busy || !rating || !condition}>Julkaise arvostelu</button>
      <p className="hint">{cap('etunimesi näkyy arvostelun yhteydessä.')}</p>
    </form>
  );
}
