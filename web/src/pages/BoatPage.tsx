import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router';
import { totalCents } from '../../../shared/pricing.ts';
import { api, type BoatDetails, type Booking } from '../api.ts';
import { cap, day, duration, euros, meters, range } from '../format.ts';
import { useScene } from '../shell.tsx';
import { useAction, useMe, useNow, useWhen, windowOf } from '../state.tsx';
import { BoatImage, Condition, Stars, WhenPicker } from '../ui.tsx';

export function BoatPage() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const queries = useQueryClient();
  const { user } = useMe();
  const [when] = useWhen();
  const [run, busy] = useAction();
  useNow(30_000);
  const { data, error } = useQuery({ queryKey: ['boat', id], queryFn: () => api<BoatDetails>('GET', `/boats/${id}`) });
  const boat = data?.boat;
  useScene(
    boat ? {
      boats: [boat], selectedId: boat.id, area: { lat: boat.homeLat, lng: boat.homeLng, radiusM: boat.radiusM },
      focus: { key: `boat-${id}`, points: [{ lat: boat.homeLat, lng: boat.homeLng }], radiusM: boat.radiusM },
    } : {},
    [boat],
  );
  if (error) return <><Link to="/" className="back">← Kaikki veneet</Link><p className="error">{error.message}</p></>;
  if (!data || !boat) return <p className="muted">Haetaan venettä…</p>;

  const { from, to } = windowOf(when);
  const clash = data.booked.find((b) => new Date(b.from) < to && new Date(b.to) > from);
  const cents = totalCents(boat, from, to);
  const own = user?.id === boat.ownerId;

  const book = async () => {
    if (!user) return void navigate('/tili', { state: { next: `/vene/${id}` } });
    const w = windowOf(when);
    let created: Booking | undefined;
    const ok = await run(async () => {
      const input = { boatId: id, startsAt: w.from, endsAt: w.to, expectedCents: cents };
      created = (await api<{ booking: Booking }>('POST', '/bookings', input)).booking;
    }, 'Varaus vahvistettu');
    if (ok && created) navigate(`/varaukset/${created.id}`);
    else void queries.invalidateQueries({ queryKey: ['boat', id] });
  };

  return (
    <>
      <Link to="/" className="back">← Kaikki veneet</Link>
      <div className="gallery" tabIndex={boat.photoIds.length > 1 ? 0 : -1}>
        {boat.photoIds.length === 0
          ? <BoatImage photoId={null} boatId={boat.id} alt="Piirroskuva, omistaja ei ole vielä lisännyt valokuvaa" />
          : boat.photoIds.map((p, i) => <BoatImage key={p} photoId={p} boatId={boat.id} alt={`${boat.name}, kuva ${i + 1}`} />)}
      </div>
      <h1>{boat.name}</h1>
      <p className="muted">{boat.place} · <Stars value={boat.rating} count={boat.reviewCount} /></p>

      <section className="booking-box" aria-label="Varaa vene">
        <p className="rates"><strong>{euros(boat.hourlyCents)}</strong> tunti{boat.dailyCents !== null && <>, enintään <strong>{euros(boat.dailyCents)}</strong> vuorokausi</>}</p>
        {own ? <p>Tämä on oma veneesi. <Link to="/omat">Siirry omiin veneisiin</Link></p> : (
          <>
            <WhenPicker />
            {boat.status === 'unavailable' && <p className="error">Veneen lukkoon ei juuri nyt saada yhteyttä, joten sitä ei voi varata.</p>}
            {boat.status !== 'unavailable' && clash && <p className="error">Vene on varattu {range(clash.from, clash.to)}. Valitse toinen aika.</p>}
            <button className="btn primary wide" disabled={busy || !!clash || boat.status === 'unavailable'} onClick={book}>
              {user ? 'Varaa' : 'Kirjaudu ja varaa'} · {duration(when.hours)} · {euros(cents)}
            </button>
            <p className="hint">Maksat suoraan omistajalle. Venho ei ota vuokrasta osuutta.</p>
          </>
        )}
      </section>

      {boat.description && <p>{boat.description}</p>}
      <dl className="specs">
        <div><dt>Paikkoja</dt><dd>{boat.seats}</dd></div>
        {boat.lengthCm && <div><dt>Pituus</dt><dd>{(boat.lengthCm / 100).toLocaleString('fi-FI')} m</dd></div>}
        <div><dt>Pelastusliivejä</dt><dd>{boat.lifeJackets || 'Ei mukana'}</dd></div>
        <div><dt>Soutualue</dt><dd>{meters(boat.radiusM)} rannasta</dd></div>
        <div><dt>Omistaja</dt><dd>{boat.ownerName}</dd></div>
      </dl>
      {boat.lifeJackets < boat.seats && <p className="hint">Liivejä on vähemmän kuin paikkoja. Ota tarvittaessa omat mukaan.</p>}
      <p><a href={`https://www.google.com/maps/dir/?api=1&destination=${boat.homeLat},${boat.homeLng}`} target="_blank" rel="noreferrer">Reittiohjeet rantaan</a></p>

      <h2>Kunto</h2>
      <Condition label="Omistajan arvio" value={boat.condition} />
      {boat.renterCondition !== null && <Condition label="Vuokraajien arvio" value={boat.renterCondition} />}
      {boat.conditionNote && <p>{boat.conditionNote}</p>}

      {data.booked.length > 0 && <><h2>Varatut ajat</h2><ul className="plain">{data.booked.map((b) => <li key={b.from}>{cap(range(b.from, b.to))}</li>)}</ul></>}

      <h2>Arvostelut</h2>
      {data.reviews.length === 0 && <p className="muted">Kukaan ei ole vielä arvioinut tätä venettä.</p>}
      <ul className="reviews">
        {data.reviews.map((r) => (
          <li key={r.id}>
            <p><Stars value={r.rating} /> <b>{r.author}</b> <span className="muted">{day(r.createdAt)} · kunto {r.condition}/5</span></p>
            {r.comment && <p>{r.comment}</p>}
          </li>
        ))}
      </ul>
    </>
  );
}
