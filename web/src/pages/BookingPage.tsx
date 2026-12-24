import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { distanceM, type LatLng } from '../../../shared/geo.ts';
import { RETURN_RADIUS_M } from '../../../shared/rules.ts';
import { nextSunset } from '../../../shared/sun.ts';
import { reachM, returnMinutes } from '../../../shared/trip.ts';
import { windAdvice, windAt } from '../../../shared/wind.ts';
import { api, type BoatDetails, type Booking, type BookingDetails } from '../api.ts';
import { ago, CONDITION, euros, meters, range, span, time } from '../format.ts';
import { startWord } from '../plan.ts';
import { useScene } from '../shell.tsx';
import { useAction, useNow, usePlan, useWind } from '../state.tsx';
import { HoldLock, Score } from '../ui.tsx';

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
  // Vaiheen vaihtuessa kartta ja uusi lause näkyviin.
  useEffect(() => { window.scrollTo(0, 0); }, [k?.status]);
  useScene(
    k && home ? {
      big: water ?? false,
      area: { ...home, radiusM: k.radiusM },
      ...(reach < k.radiusM ? { reachM: reach } : {}),
      live: [{ ...(k.position ?? home), id: k.boatId, name: k.boatName, alarm: k.alerts.includes('outside'), heading: heading(data.track) }],
      ...(water ? { track: data.track } : {}),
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
  const directions = <a className="btn" href={`https://www.google.com/maps/dir/?api=1&destination=${k.homeLat},${k.homeLng}`} target="_blank" rel="noreferrer">Reitti rantaan</a>;

  return (
    <>
      {k.status === 'confirmed' && (now < starts
        ? <Moment say={`${k.boatName} odottaa sinua ${startWord(new Date(k.startsAt))}.`} sub={`${k.place}. Lukko avautuu ${span(starts - now)} päästä. Muuta ei tarvitse tehdä.`}><div className="actions">{directions}{cancel}</div></Moment>
        : (
          <Moment say={`${k.boatName} on valmiina.`} sub={`${k.place}. Kun olet veneen vieressä, pidä sormea lukolla.`}>
            <HoldLock open={false} label="Avaa lukko" busy={busy} onDone={() => act('unlock')} />
            <div className="actions">{directions}{cancel}</div>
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
  const sunset = nextSunset(new Date(now));
  const dusk = sunset && sunset.getTime() - now < 3 * 60 * MIN ? ` Aurinko laskee klo ${time(sunset)}.` : '';
  const demo = k.demo && <DemoRow id={k.id} />;
  const pause = open && <button className="btn" disabled={busy} onClick={() => act('lock')}>Lukitse tauon ajaksi</button>;
  const bring = atHome && open && <button className="btn" disabled={busy} onClick={() => act('return')}>Palauta vene</button>;

  if (lock.state !== lock.desiredState) return <Moment say={open ? 'Lukko avautuu…' : 'Lukko sulkeutuu…'} sub="" />;
  if (!open) {
    return (
      <Moment say="Vene on lukossa tauon ajan." sub={`Takaisin kotirannassa viimeistään klo ${hm(ends)}.`}>
        <HoldLock open={false} label="Avaa lukko" busy={busy} onDone={() => act('unlock')} />
        {atHome && <button className="btn" disabled={busy} onClick={() => act('return')}>Palauta vene</button>}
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
  const far = away === null ? 'Sijaintia ei saada juuri nyt.' : away <= RETURN_RADIUS_M ? `Takaisin viimeistään klo ${hm(ends)}.` : `Rantaan ${meters(away)}, noin ${Math.max(1, Math.round(need))} min.`;
  const age = old ? ` Sijainti on vanha (${ago(lock.seenAt, now)}).` : '';
  const say = outside ? 'Olet alueen ulkopuolella. Käänny takaisin.'
    : now > ends ? `Olet myöhässä ${span(now - ends)}. Tule rantaan.`
    : spare < 0 ? `Käänny nyt. Myöhästyt noin ${Math.ceil(-spare)} min.`
    : spare < 8 ? 'Käänny nyt kotiin.'
    : !been ? 'Hyvää matkaa.'
    : `Käänny viimeistään klo ${hm(turn)}.`;
  const alarm = outside || spare < 0;
  return (
    <Moment say={say} alarm={alarm} sub={<>{!been && advice ? `${advice} ` : ''}{far}{outside ? ' Omistaja näkee veneen sijainnin.' : dusk}{age}</>}>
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
