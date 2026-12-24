import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { distanceM } from '../../../shared/geo.ts';
import { api, type MyBoat } from '../api.ts';
import { ago, ALERT, cap, euros, meters, range, time } from '../format.ts';
import { startWord } from '../plan.ts';
import { useScene } from '../shell.tsx';
import { useAction, useNow, useNotice } from '../state.tsx';
import { BoatImage, Field } from '../ui.tsx';

export const useMyBoats = () => useQuery({ queryKey: ['my-boats'], queryFn: () => api<{ boats: MyBoat[]; lockPriceCents: number | null }>('GET', '/my/boats') });

export function MyBoats() {
  const { data, error } = useMyBoats();
  const boats = data?.boats;
  useScene(
    {
      live: (boats ?? []).map((b) => ({ id: b.id, name: b.name, lat: b.lock?.lat ?? b.homeLat, lng: b.lock?.lng ?? b.homeLng, alarm: b.alerts.length > 0 })),
      ...(boats?.length ? { focus: { key: 'mine', points: boats.map((b) => ({ lat: b.homeLat, lng: b.homeLng })) } } : {}),
    },
    [boats],
  );
  const urgent = boats?.filter(needsOwner) ?? [];
  const calm = boats?.filter((b) => !needsOwner(b)) ?? [];
  const news = boats && headline(boats);
  return (
    <>
      <h1 className={news?.alarm ? 'say alarm' : 'say'} aria-live="polite">{news?.say ?? 'Omat veneet'}</h1>
      {news?.sub && <p className="muted">{news.sub}</p>}
      {error && <p className="error">{error.message}</p>}
      {boats?.length === 0 && (
        <div className="pitch">
          <p>Anna veneesi soutaa muillekin. Päätät hinnan itse ja pidät vuokratulot kokonaan.</p>
          <p>Tarvitset vain GPS-lukon: se avaa veneen vuokraajalle ja kertoo sinulle, missä vene liikkuu.</p>
        </div>
      )}
      {urgent.map((b) => <BoatCard key={b.id} boat={b} lockPrice={data!.lockPriceCents} />)}
      {calm.length > 0 && (
        <details>
          <summary>{urgent.length ? 'Muut veneet' : 'Veneeni'} ({calm.length})</summary>
          {calm.map((b) => <BoatCard key={b.id} boat={b} lockPrice={data!.lockPriceCents} />)}
        </details>
      )}
      {boats && <Link className={boats.length ? 'btn' : 'btn primary'} to="/omat/uusi">Ilmoita vene</Link>}
    </>
  );
}

const LOW_BATTERY = 20;
const lowBattery = (b: MyBoat) => b.lock?.battery != null && b.lock.battery < LOW_BATTERY;
/** Vene, josta omistajan kannattaa tietää juuri nyt. Muut pysyvät piilossa. */
const needsOwner = (b: MyBoat) => b.alerts.length > 0 || !b.lock?.seenAt || lowBattery(b) || b.bookings.some((k) => k.status === 'active');

/** Yksi lause omistajalle: ensin poikkeukset, sitten vesillä olevat, muuten rauha. */
function headline(boats: MyBoat[]): { say: string; sub: string; alarm?: boolean } | null {
  if (boats.length === 0) return null;
  for (const kind of ['moved', 'outside', 'late', 'open'] as const) {
    const b = boats.find((x) => x.alerts.some((a) => a.kind === kind));
    if (!b) continue;
    const away = b.lock?.lat != null && b.lock.lng != null ? `${cap(meters(distanceM({ lat: b.lock.lat, lng: b.lock.lng }, { lat: b.homeLat, lng: b.homeLng })))} kotirannasta.` : '';
    return { alarm: true, ...{
      moved: { say: `${b.name} liikkuu ilman vuokrausta.`, sub: away },
      outside: { say: `${b.name} on alueen ulkopuolella.`, sub: `Vuokraaja sai jo pyynnön kääntyä. ${away}` },
      late: { say: `${b.name} on myöhässä.`, sub: `Vuokraaja tietää asiasta. ${away}` },
      open: { say: `${b.name} jäi auki.`, sub: 'Käy sulkemassa lukko.' },
    }[kind] };
  }
  const out = boats.flatMap((b) => b.bookings.filter((k) => k.status === 'active').map((k) => ({ b, k })))[0];
  if (out) return { say: `${out.b.name} on vesillä ja palaa viimeistään klo ${time(out.k.endsAt)}.`, sub: 'Kaikki on kunnossa. Sinun ei tarvitse tehdä mitään.' };
  const setup = boats.find((b) => !b.lock?.seenAt);
  if (setup) return { say: `${setup.name} odottaa lukkoa.`, sub: 'Vene tulee kartalle, kun lukko on liitetty.' };
  const low = boats.find(lowBattery);
  if (low) return { say: `Lataa lukon akku: ${low.name}.`, sub: `Akkua on jäljellä ${low.lock!.battery} %.` };
  const next = boats.flatMap((b) => b.bookings.map((k) => ({ b, k }))).sort((x, y) => x.k.startsAt.localeCompare(y.k.startsAt))[0];
  return {
    say: 'Kaikki on kunnossa.',
    sub: next ? `Seuraavaksi ${next.k.renterName.split(' ')[0]} lähtee ${startWord(new Date(next.k.startsAt))}: ${next.b.name}, ${euros(next.k.totalCents)} sinulle.`
      : 'Veneet ovat rannassa ja lukossa. Kerromme, jos jotain tapahtuu.',
  };
}

function BoatCard({ boat, lockPrice }: { boat: MyBoat; lockPrice: number | null }) {
  const queries = useQueryClient();
  const now = useNow();
  const [run, busy] = useAction();
  const { lock } = boat;
  const act = async (id: number, what: string, question: string, done: string) => {
    if (!confirm(question)) return;
    await run(() => api('POST', `/bookings/${id}/${what}`), done);
    await queries.invalidateQueries({ queryKey: ['my-boats'] });
  };
  return (
    <article className="my-boat">
      <header>
        <BoatImage photoId={boat.photoIds[0]} boatId={boat.id} />
        <div>
          <h2>{boat.name}</h2>
          <p className="muted">{boat.place} · {euros(boat.hourlyCents)}/h</p>
          <p>{!boat.listed ? 'Piilotettu vuokraajilta' : lock?.seenAt ? 'Vuokrattavana kartalla' : 'Ei vielä kartalla'}</p>
        </div>
        <Link to={`/omat/${boat.id}`} className="btn small">Muokkaa</Link>
      </header>
      {boat.alerts.map((a) => <p key={a.id} className="error" role="alert">{ALERT[a.kind]} ({ago(a.createdAt, now)})</p>)}
      {lock ? (
        <p className="lock-line">
          Lukko {lock.serial}{lock.seenAt
            ? <>: <b>{lock.state === 'unlocked' ? 'auki' : 'kiinni'}</b>{lock.battery !== null && `, akku ${lock.battery} %`}, yhteys {ago(lock.seenAt, now)}</>
            : <>: odottaa ensimmäistä yhteyttä. Kiinnitä lukko veneeseen ja kytke se päälle.</>}
        </p>
      ) : <LockSetup boat={boat} price={lockPrice} />}
      {boat.bookings.length > 0 && (
        <ul className="plain bookings">
          {boat.bookings.map((k) => (
            <li key={k.id}>
              <div>
                <b>{k.status === 'active' ? 'Vesillä nyt' : cap(range(k.startsAt, k.endsAt))}</b>
                <p className="muted">{k.renterName}{k.renterPhone && <>, <a href={`tel:${k.renterPhone.replace(/[^\d+]/g, '')}`}>{k.renterPhone}</a></>} · {euros(k.totalCents)}</p>
              </div>
              {k.status === 'active'
                ? <button className="btn small" disabled={busy} onClick={() => act(k.id, 'return', 'Merkitäänkö vene palautetuksi? Lukko sulkeutuu.', 'Vuokraus päätetty')}>Päätä vuokraus</button>
                : <button className="btn small" disabled={busy} onClick={() => act(k.id, 'cancel', 'Perutaanko varaus?', 'Varaus peruttu')}>Peru</button>}
            </li>
          ))}
        </ul>
      )}
      {boat.completed.count > 0 && <p className="muted">{boat.completed.count === 1 ? 'Yksi vuokraus' : `${boat.completed.count} vuokrausta`}, yhteensä {euros(boat.completed.cents)}</p>}
    </article>
  );
}

function LockSetup({ boat, price }: { boat: MyBoat; price: number | null }) {
  const queries = useQueryClient();
  const notice = useNotice();
  const [run, busy] = useAction();
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const ordered = boat.orderStatus !== null;
  const order = async (e: FormEvent) => {
    e.preventDefault();
    await run(async () => {
      const { demoPairingCode } = await api<{ demoPairingCode: string | null }>('POST', `/boats/${boat.id}/lock-order`, { address });
      if (demoPairingCode) setCode(demoPairingCode);
      notice(demoPairingCode ? 'Demo: lukko toimitettiin heti ja koodi täytettiin valmiiksi' : 'Lukko tilattu');
    });
    await queries.invalidateQueries({ queryKey: ['my-boats'] });
  };
  const pair = async (e: FormEvent) => {
    e.preventDefault();
    await run(() => api('POST', `/boats/${boat.id}/lock`, { code }), 'Lukko liitetty veneeseen');
    await queries.invalidateQueries({ queryKey: ['my-boats'] });
  };
  return (
    <div className="lock-setup">
      {!ordered && (
        <form onSubmit={order}>
          <h3>1. Tilaa GPS-lukko</h3>
          <p>{price === null ? 'Vahvistamme lukon hinnan sinulle ennen toimitusta.' : <>Lukko maksaa <strong>{euros(price)}</strong>. Muita maksuja ei ole.</>}</p>
          <Field label="Toimitusosoite"><input required minLength={8} maxLength={300} autoComplete="street-address" value={address} onChange={(e) => setAddress(e.target.value)} /></Field>
          <button className="btn primary" disabled={busy}>Tilaa lukko</button>
        </form>
      )}
      <form onSubmit={pair}>
        <h3>{ordered ? (boat.orderStatus === 'shipped' ? 'Lukko on matkalla' : 'Lukko on tilattu') : '2. Liitä lukko veneeseen'}</h3>
        <Field label="Koodi lukon pakkauksesta"><input required placeholder="ABCDE-12345" autoCapitalize="characters" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} /></Field>
        <button className={ordered ? 'btn primary' : 'btn'} disabled={busy}>Liitä lukko</button>
      </form>
    </div>
  );
}
