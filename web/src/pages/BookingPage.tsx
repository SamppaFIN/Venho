import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { distanceM, type LatLng } from '../../../shared/geo.ts';
import { HOUR, totalCents } from '../../../shared/pricing.ts';
import { RETURN_RADIUS_M } from '../../../shared/rules.ts';
import { nextSunrise, nextSunset, sunUp } from '../../../shared/sun.ts';
import { reachM, returnMinutes } from '../../../shared/trip.ts';
import { windAdvice, windAt } from '../../../shared/wind.ts';
import { api, type BoatDetails, type Booking, type BookingDetails } from '../api.ts';
import { ago, cap, CONDITION, duration, euros, meters, range, span, time } from '../format.ts';
import { HOURS, startWord, sunAdvice } from '../plan.ts';
import { useScene } from '../shell.tsx';
import { useAction, useNow, usePlan, useWind, windowOf, type When } from '../state.tsx';
import { HoldLock, Score, WhenPicker } from '../ui.tsx';

const MIN = 60_000;
/** Tätä vanhempi sijainti kerrotaan vanhaksi. */
const STALE_MS = 5 * MIN;
const hm = (t: number) => time(new Date(t));

export function BookingPage() {
  const id = Number(useParams().id);
  const queries = useQueryClient();
  const now = useNow(5000);
  const [run, busy] = useAction();
  const wind = useWind();
  const [, change] = usePlan();
  // Varattu vene ei saa jäädä seuraavan suunnitelman toiveeksi.
  useEffect(() => { change({ boatId: null }); }, [change]);
  const { data, error } = useQuery({ queryKey: ['booking', id], queryFn: () => api<BookingDetails>('GET', `/bookings/${id}`) });
  const k = data?.booking;
  const home = k && { lat: k.homeLat, lng: k.homeLng };
  const reach = k?.status === 'active' ? reachM((new Date(k.endsAt).getTime() - now) / MIN) : Infinity;
  const water = k?.status === 'active';
  const outside = k?.alerts.includes('outside') ?? false;
  const [changing, setChanging] = useState(false);
  // Vaiheen vaihtuessa ja hälytyksen alkaessa kartta ja uusi lause näkyviin.
  useEffect(() => { window.scrollTo(0, 0); }, [k?.status, outside]);
  useScene(
    k && home ? {
      ...(water ? { size: 'big' as const } : k.status === 'confirmed' ? { size: 'small' as const } : {}),
      area: { ...home, radiusM: k.radiusM },
      ...(reach < k.radiusM ? { reachM: reach } : {}),
      live: [{ ...(k.position ?? home), id: k.boatId, name: k.boatName, alarm: outside, heading: heading(data.track) }],
      ...(water ? { track: data.track, ...(k.position ? { follow: { ...k.position, urgent: outside } } : {}) } : {}),
      focus: { key: `booking-${id}-${water}`, points: [home], radiusM: water ? k.radiusM : 260 },
    } : {},
    [data, Math.round(reach / 25)],
  );
  if (error) return <><Link to="/varaukset" className="back">← Varaukset</Link><p className="error">{error.message}</p></>;
  if (!k || !home) return <p className="muted">Haetaan varausta…</p>;

  const refresh = () => Promise.all(['booking', 'bookings', 'boats', 'boat'].map((key) => queries.invalidateQueries({ queryKey: [key] })));
  const act = async (what: string, done?: string) => { await run(() => api('POST', `/bookings/${id}/${what}`), done); await refresh(); };
  const starts = new Date(k.startsAt).getTime();
  const contact = k.ownerPhone && <a className="btn" href={`tel:${k.ownerPhone.replace(/[^\d+]/g, '')}`}>Soita omistajalle</a>;
  const cancel = <button className="btn" disabled={busy} onClick={() => confirm('Perutaanko varaus?') && act('cancel', 'Varaus peruttu')}>Peru varaus</button>;
  // Varauksen ydin heti näkyviin: mitä, milloin, mihin hintaan ja miten sen saa muutettua.
  const facts = <><b>{cap(range(k.startsAt, k.endsAt))}, {euros(k.totalCents)}</b><br /></>;
  const choices = (
    <div className="actions tight">
      <a className="btn" href={`https://www.google.com/maps/dir/?api=1&destination=${k.homeLat},${k.homeLng}`} target="_blank" rel="noreferrer" aria-label="Reitti rantaan">Reitti</a>
      <button className="btn" onClick={() => setChanging(true)}>Vaihda aikaa</button>
      {cancel}
    </div>
  );
  const light = sunAdvice(new Date(Math.max(now, starts)), new Date(k.endsAt));

  return (
    <>
      {k.status === 'confirmed' && (changing
        ? <ChangeTime k={k} onClose={() => setChanging(false)} onDone={refresh} />
        : now < starts
        ? <Moment say={`${k.boatName} odottaa sinua ${startWord(new Date(k.startsAt))}.`} sub={<>{facts}{k.place}. Lukko avautuu {span(starts - now)} päästä. {light}</>}>{choices}</Moment>
        : (
          <Moment say={`${k.boatName} on varattu.`} sub={<>{facts}{k.place}. Pidä sormea lukolla, kun olet veneellä. {light}</>}>
            <HoldLock open={false} label="Avaa lukko" busy={busy} onDone={() => act('unlock')} />
            {choices}
          </Moment>
        ))}
      {k.status === 'active' && k.lock && <OnWater k={k} track={data.track} home={home} now={now} busy={busy} act={act} contact={contact} advice={(() => { const w = windAt(wind, new Date(now)); return w ? windAdvice(w, true) : ''; })()} />}
      {k.status === 'completed' && <Ashore k={k} onDone={refresh} />}
      {k.status === 'cancelled' && <Moment say="Varaus on peruttu." sub=""><Link className="btn primary big" to="/">Etsi toinen vene</Link></Moment>}
      {k.status === 'expired' && <Moment say="Reissu jäi väliin." sub="Vuokra-aika päättyi, eikä venettä otettu käyttöön."><Link className="btn primary big" to="/">Uusi reissu</Link></Moment>}

      <details>
        <summary>Varauksen tiedot</summary>
        <p>{k.boatName}, {k.place}<br />{range(k.startsAt, k.endsAt)}</p>
        {k.paymentInfo !== null && <p><strong>{euros(k.totalCents)}</strong> suoraan omistajalle. {k.paymentInfo || 'Sovi maksutavasta omistajan kanssa.'}</p>}
        <p>Omistaja {k.ownerName}{k.ownerPhone && `, ${k.ownerPhone}`}</p>
        {k.lock && k.lock.battery !== null && <p>Lukon akku {k.lock.battery} %</p>}
        <p><Link to={`/vene/${k.boatId}`}>Veneen tiedot</Link> · <Link to="/varaukset">Kaikki varaukset</Link></p>
      </details>
    </>
  );
}

/** Vanha aika pysyy voimassa, kunnes uusi on vahvistettu. */
function ChangeTime({ k, onClose, onDone }: { k: Booking; onClose: () => void; onDone: () => Promise<unknown> }) {
  const starts = new Date(k.startsAt);
  const length = (new Date(k.endsAt).getTime() - starts.getTime()) / HOUR;
  const [when, setWhen] = useState<When>({ start: starts.getTime() > Date.now() ? starts : null, hours: HOURS.find((h) => h >= length) ?? 168 });
  const { data } = useQuery({ queryKey: ['boat', k.boatId], queryFn: () => api<BoatDetails>('GET', `/boats/${k.boatId}`) });
  const [run, busy] = useAction();
  const { from, to } = windowOf(when);
  const clash = data?.booked.find((b) => new Date(b.from).getTime() !== starts.getTime() && new Date(b.from) < to && new Date(b.to) > from);
  const cents = data && totalCents(data.boat, from, to);
  const save = async () => {
    const w = windowOf(when);
    if (await run(() => api('POST', `/bookings/${k.id}/change`, { startsAt: w.from, endsAt: w.to, expectedCents: cents }), 'Aika vaihdettu')) { await onDone(); onClose(); }
  };
  return (
    <Moment say="Milloin haluat lähteä?" sub={`Nyt varattu ${range(k.startsAt, k.endsAt)}.`}>
      <WhenPicker value={when} onChange={(next) => setWhen({ ...when, ...next })} />
      {clash && <p className="error">Vene on varattu {range(clash.from, clash.to)}. Valitse toinen aika.</p>}
      <div className="actions">
        <button className="btn primary big" disabled={busy || !cents || !!clash} onClick={save}>Vaihda · {duration(when.hours)}{cents !== undefined && ` · ${euros(cents)}`}</button>
        <button className="btn big" onClick={onClose}>Älä vaihda</button>
      </div>
    </Moment>
  );
}

function heading(track: LatLng[]): number {
  const [a, b] = [track.at(-2), track.at(-1)];
  if (!a || !b || (a.lat === b.lat && a.lng === b.lng)) return 200;
  return (Math.atan2((b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180), b.lat - a.lat) * 180) / Math.PI;
}

function Moment({ say, sub, alarm = false, children }: { say: string; sub: ReactNode; alarm?: boolean; children?: ReactNode }) {
  return (
    <>
      <h1 className={alarm ? 'say alarm' : 'say'} aria-live={alarm ? 'assertive' : 'polite'}>{say}</h1>
      {sub && <p className="muted">{sub}</p>}
      {children}
    </>
  );
}

/** Vesillä näytetään yksi asia kerrallaan: ensin vaara, sitten kiire, muuten viimeinen kääntymishetki. */
function OnWater({ k, track, home, now, busy, act, contact, advice }: {
  k: Booking; track: LatLng[]; home: LatLng; now: number; busy: boolean; act: (what: string, done?: string) => Promise<void>; contact: ReactNode; advice: string;
}) {
  const lock = k.lock!;
  const ends = new Date(k.endsAt).getTime();
  const away = k.position ? distanceM(k.position, home) : null;
  const need = returnMinutes(away ?? 0);
  const turn = ends - need * MIN;
  const spare = (turn - now) / MIN;
  const atHome = away !== null && away <= RETURN_RADIUS_M;
  const been = track.some((p) => distanceM(p, home) > RETURN_RADIUS_M);
  const outside = k.alerts.includes('outside');
  const open = lock.desiredState === 'unlocked';
  const old = now - new Date(lock.seenAt).getTime() > STALE_MS;
  const at = new Date(now);
  const up = sunUp(at);
  const turnsAt = up ? nextSunset(at) : nextSunrise(at);
  const dusk = !turnsAt ? '' : !up ? ` Pidä valo esillä, aurinko nousee vasta klo ${time(turnsAt)}.` : turnsAt.getTime() - now < 3 * 60 * MIN ? ` Aurinko laskee klo ${time(turnsAt)}.` : '';
  const demo = k.demo && <DemoRow id={k.id} />;
  const pause = open && <button className="btn" disabled={busy} onClick={() => act('lock')}>Lukitse tauon ajaksi</button>;
  const bring = atHome && open && <button className="btn" disabled={busy} onClick={() => act('return')}>Palauta vene</button>;

  if (lock.state !== lock.desiredState) return <Moment say={open ? 'Lukko avautuu…' : 'Lukko sulkeutuu…'} sub="" />;
  const far = away === null ? 'Sijaintia ei saada juuri nyt.' : atHome ? `Takaisin viimeistään klo ${hm(ends)}.` : `Rantaan ${meters(away)}, noin ${Math.max(1, Math.round(need))} min.`;
  const age = old ? ` Sijainti on vanha (${ago(lock.seenAt, now)}).` : '';
  const seen = outside ? ' Omistaja näkee veneen sijainnin.' : dusk;
  if (!open) {
    // Tauko ei saa peittää vaaraa eikä kiirettä.
    const go = outside ? 'Olet alueen ulkopuolella.'
      : now > ends ? `Olet myöhässä ${span(now - ends)}.`
      : atHome ? ''
      : spare < 0 ? `Lähde nyt. Myöhästyt noin ${Math.ceil(-spare)} min.`
      : spare < 8 ? 'Lähde nyt kotiin.' : '';
    const alarm = outside || now > ends || (!atHome && spare < 0);
    return (
      <Moment say={go || 'Vene on lukossa tauon ajan.'} alarm={alarm} sub={<>{go ? 'Vene on lukossa. ' : atHome ? '' : `Lähde viimeistään klo ${hm(turn)}. `}{far}{seen}{age}</>}>
        <HoldLock open={false} label="Avaa lukko" busy={busy} onDone={() => act('unlock')} />
        <div className="actions">{atHome && <button className="btn" disabled={busy} onClick={() => act('return')}>Palauta vene</button>}{alarm && contact}</div>
      </Moment>
    );
  }
  if (atHome && been) {
    return (
      <Moment say={`Kiinnitä ${k.boatName} laituriin.`} sub="Pidä sitten sormea lukolla. Vuokraus päättyy siihen.">
        <HoldLock open label="Sulje lukko ja palauta" busy={busy} onDone={() => act('return')} />
        {demo}
      </Moment>
    );
  }
  const say = outside ? 'Olet alueen ulkopuolella. Käänny takaisin.'
    : now > ends ? `Olet myöhässä ${span(now - ends)}. Tule rantaan.`
    : spare < 0 ? `Käänny nyt. Myöhästyt noin ${Math.ceil(-spare)} min.`
    : spare < 8 ? 'Käänny nyt kotiin.'
    : !been ? 'Hyvää matkaa.'
    : `Käänny viimeistään klo ${hm(turn)}.`;
  const alarm = outside || spare < 0;
  return (
    <Moment say={say} alarm={alarm} sub={<>{!been && advice ? `${advice} ` : ''}{far}{seen}{age}</>}>
      <div className="actions">{pause}{bring}{alarm && contact}</div>
      {demo}
    </Moment>
  );
}

function DemoRow({ id }: { id: number }) {
  const [run, moving] = useAction();
  const move = (goal: string) => run(() => api('POST', `/demo/bookings/${id}/move`, { goal }));
  return (
    <div className="demo">
      <p>Demo: vene liikkuu itsestään, nopeutettuna.</p>
      <button className="btn small" disabled={moving} onClick={() => move('home')}>Rantaan</button>
      <button className="btn small" disabled={moving} onClick={() => move('outside')}>Ulos alueelta</button>
      <button className="btn small" disabled={moving} onClick={() => move('lake')}>Soutele</button>
    </div>
  );
}

/** Palautuksen jälkeen: pitikö luvattu kunto, ja millainen reissu oli. */
function Ashore({ k, onDone }: { k: Booking; onDone: () => Promise<unknown> }) {
  const { data, isPending } = useQuery({ queryKey: ['boat', k.boatId], queryFn: () => api<BoatDetails>('GET', `/boats/${k.boatId}`), enabled: !k.reviewed, retry: false });
  const promised = data?.boat.condition;
  const [condition, setCondition] = useState(0);
  const [differs, setDiffers] = useState(false);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [run, busy] = useAction();
  const paid = `${euros(k.totalCents)} suoraan omistajalle.`;
  if (k.reviewed) return <Moment say="Kiitos!" sub={`Arviosi auttaa seuraavaa soutajaa. ${paid}`}><Link className="btn primary big" to="/">Uusi reissu</Link></Moment>;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await run(() => api('POST', `/bookings/${k.id}/review`, { rating, condition, comment }))) await onDone();
  };
  const back = k.returnedAt ? `Perillä klo ${time(k.returnedAt)}.` : 'Perillä.';
  if (!condition && !differs && promised) {
    return (
      <Moment say={`${back} ${paid}`} sub={`Omistaja lupasi: kunto ${CONDITION[promised]!.toLowerCase()}. Pitikö se paikkansa?`}>
        <div className="actions">
          <button className="btn primary big" onClick={() => setCondition(promised)}>Piti</button>
          <button className="btn big" onClick={() => setDiffers(true)}>Ei ihan</button>
        </div>
      </Moment>
    );
  }
  if (isPending) return <Moment say={`${back} ${paid}`} sub="" />;
  return (
    <Moment say={`${back} ${paid}`} sub="">
      <form onSubmit={submit}>
        {(differs || !promised) && <Score label="Millainen kunto oli?" value={condition} onChange={setCondition} words={CONDITION} />}
        <Score label="Entä reissu?" value={rating} onChange={setRating} />
        <label className="field"><span>{differs ? 'Mikä oli pielessä?' : 'Terveiset seuraavalle'} (ei pakollinen)</span><textarea rows={3} maxLength={1500} value={comment} onChange={(e) => setComment(e.target.value)} /></label>
        <button className="btn primary big" disabled={busy || !rating || !condition}>Valmis</button>
        <p className="hint">Etunimesi näkyy arvostelun yhteydessä.</p>
      </form>
    </Moment>
  );
}
