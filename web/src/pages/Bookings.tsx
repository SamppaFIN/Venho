import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api, type Booking } from '../api.ts';
import { cap, euros, range } from '../format.ts';
import { BoatImage } from '../ui.tsx';

const LABEL: Record<Booking['status'], string> = { active: 'Käynnissä', confirmed: 'Tulossa', completed: 'Palautettu', cancelled: 'Peruttu', expired: 'Käyttämättä' };

export function Bookings() {
  const { data, error } = useQuery({ queryKey: ['bookings'], queryFn: () => api<{ bookings: Booking[] }>('GET', '/bookings') });
  return (
    <main className="page">
      <h1>Varaukset</h1>
      {error && <p className="error">{error.message}</p>}
      {data?.bookings.length === 0 && <p>Sinulla ei ole vielä varauksia. <Link to="/">Etsi vene kartalta</Link></p>}
      <ul className="boat-list">
        {data?.bookings.map((b) => (
          <li key={b.id}>
            <Link to={`/varaukset/${b.id}`}>
              <BoatImage photoId={b.photoId} boatId={b.boatId} />
              <div>
                <h2>{b.boatName}</h2>
                <p className="muted">{b.place}</p>
                <p>{cap(range(b.startsAt, b.endsAt))}</p>
                {b.status === 'completed' && !b.reviewed && <p className="cue">Arvostele vene</p>}
              </div>
              <div className="price"><strong>{euros(b.totalCents)}</strong><span className={`badge ${b.status}`}>{LABEL[b.status]}</span></div>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
