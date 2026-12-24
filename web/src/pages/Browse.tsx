import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { distanceM } from '../../../shared/geo.ts';
import { totalCents } from '../../../shared/pricing.ts';
import { api, type Boat } from '../api.ts';
import { CONDITION, duration, euros, meters, STATUS } from '../format.ts';
import { useScene } from '../shell.tsx';
import { useWhen, windowOf } from '../state.tsx';
import { BoatImage, Stars, WhenPicker } from '../ui.tsx';

type Sort = 'near' | 'price' | 'rating';

export function Browse() {
  const navigate = useNavigate();
  const [when] = useWhen();
  const [seats, setSeats] = useState(1);
  const [sort, setSort] = useState<Sort>('price');
  const { data, error, isPending } = useQuery({
    queryKey: ['boats', when.start?.getTime() ?? 'now', when.hours],
    queryFn: () => {
      const { from, to } = windowOf(when);
      return api<{ boats: Boat[] }>('GET', `/boats?from=${from.toISOString()}&to=${to.toISOString()}`);
    },
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const all = data?.boats;
  const fitting = useMemo(() => all?.filter((b) => b.seats >= seats) ?? [], [all, seats]);
  const me = useScene(
    { boats: fitting, onSelect: (id) => navigate(`/vene/${id}`), ...(all ? { focus: { key: 'all', points: all } } : {}) },
    [fitting],
  );
  const boats = useMemo(() => {
    const free = (b: Boat) => (b.status === 'available' ? 0 : 1);
    const by: Record<Sort, (a: Boat, b: Boat) => number> = {
      near: (a, b) => (me ? distanceM(me, a) - distanceM(me, b) : 0),
      price: (a, b) => a.hourlyCents - b.hourlyCents,
      rating: (a, b) => (b.rating ?? 0) - (a.rating ?? 0),
    };
    return [...fitting].sort((a, b) => free(a) - free(b) || by[sort](a, b));
  }, [fitting, sort, me]);
  const freeCount = boats.filter((b) => b.status === 'available').length;
  const { from, to } = windowOf(when);

  return (
    <>
      <h1>Soutuvene Pyhäjärvelle</h1>
      <WhenPicker />
      <div className="filters">
        <label className="inline"><span>Paikkoja</span>
          <select value={seats} onChange={(e) => setSeats(Number(e.target.value))}>
            {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>väh. {n}</option>)}
          </select>
        </label>
        <label className="inline"><span>Järjestys</span>
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="price">Halvin ensin</option>
            <option value="rating">Paras arvosana</option>
            {me && <option value="near">Lähin ensin</option>}
          </select>
        </label>
      </div>
      {error && <p className="error">{error.message}</p>}
      {isPending && <p className="muted">Haetaan veneitä…</p>}
      {all && <p className="count" aria-live="polite">{freeCount === 0 ? 'Ei vapaita veneitä tälle ajalle' : `${freeCount} vapaana`}{boats.length > freeCount && `, ${boats.length - freeCount} varattuna tai pois käytöstä`}</p>}
      <ul className="boat-list">
        {boats.map((b) => (
          <li key={b.id} className={b.status}>
            <Link to={`/vene/${b.id}`}>
              <BoatImage photoId={b.photoIds[0]} boatId={b.id} />
              <div>
                <h2>{b.name}</h2>
                <p className="muted">{b.place}{me && `, ${meters(distanceM(me, b))}`}</p>
                <p className="facts">{b.seats} paikkaa · Kunto {CONDITION[b.condition]!.toLowerCase()}</p>
                <p><Stars value={b.rating} count={b.reviewCount} /></p>
              </div>
              <div className="price">
                {b.status === 'available'
                  ? <><strong>{euros(totalCents(b, from, to))}</strong><span className="muted">{duration(when.hours)}</span></>
                  : <span className="badge">{STATUS[b.status]}</span>}
              </div>
            </Link>
          </li>
        ))}
      </ul>
      {all?.length === 0 && <p>Yhtään venettä ei ole vielä ilmoitettu. <Link to="/omat/uusi">Ilmoita ensimmäinen</Link></p>}
    </>
  );
}
