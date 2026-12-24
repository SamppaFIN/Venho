import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, type MyBoat } from '../api.ts';
import { ago, ALERT, cap, euros, range } from '../format.ts';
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
  return (
    <>
      <h1>Omat veneet</h1>
      {error && <p className="error">{error.message}</p>}
      {boats?.length === 0 && (
        <div className="pitch">
          <p>Anna veneesi soutaa muillekin. Päätät hinnan itse ja pidät vuokratulot kokonaan.</p>
          <p>Tarvitset vain GPS-lukon: se avaa veneen vuokraajalle ja kertoo sinulle, missä vene liikkuu.</p>
        </div>
      )}
      {boats && <Link className="btn primary" to="/omat/uusi">Ilmoita vene</Link>}
      {boats?.map((b) => <BoatCard key={b.id} boat={b} lockPrice={data!.lockPriceCents} />)}
    </>
  );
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
      {boat.alerts.map((a) => <p key={a.id} className="alarm" role="alert">{ALERT[a.kind]} ({ago(a.createdAt, now)})</p>)}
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
