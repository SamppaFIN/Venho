import { createContext, useContext, useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import type { LatLng } from '../../shared/geo.ts';
import { api, DEMO_SITE, type Booking } from './api.ts';
import { ChartMap, type Scene } from './map/ChartMap.tsx';
import { useAction, useEnter, useLight, useLiveUpdates, useMe } from './state.tsx';
import { Icon } from './ui.tsx';

interface MapContext { setScene: (s: Scene) => void; me: LatLng | null }
const Context = createContext<MapContext>({ setScene: () => {}, me: null });

export const useMyPlace = () => useContext(Context).me;

/** Sivu kertoo, mitä kartalla näkyy. Kartta itse pysyy paikallaan sivulta toiselle siirryttäessä. */
export function useScene(scene: Scene, deps: unknown[]): LatLng | null {
  const { setScene, me } = useContext(Context);
  useEffect(() => { setScene(scene); }, deps);
  return me;
}

export function MapShell() {
  const [scene, setScene] = useState<Scene>({});
  const [me, setMe] = useState<LatLng | null>(null);
  const { pathname } = useLocation();
  return (
    <Context value={{ setScene, me }}>
      {/* Kartta on lähdekoodissa viimeisenä, jotta näppäimistöllä pääsee ensin varaamaan. */}
      <div className={`split ${scene.size ?? ''}`}>
        <main className="panel" key={pathname}><Outlet /></main>
        <section className="map-area" aria-label="Kartta"><ChartMap scene={scene} me={me} onMe={setMe} /></section>
      </div>
    </Context>
  );
}

export function Layout() {
  useLiveUpdates();
  useLight();
  const { user } = useMe();
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return (
    <>
      <header className="top">
        <NavLink to="/" className="brand">Venho</NavLink>
        <nav aria-label="Päävalikko">
          <NavLink to="/" end className={({ isActive }) => (isActive || pathname.startsWith('/vene/') ? 'active' : '')}><Icon name="map" />Veneet</NavLink>
          <NavLink to="/varaukset"><Icon name="ticket" />Varaukset</NavLink>
          <NavLink to="/omat"><Icon name="boat" />Omat veneet</NavLink>
          <NavLink to="/tili"><Icon name="user" />{user ? user.name.split(' ')[0] : 'Kirjaudu'}</NavLink>
        </nav>
      </header>
      {DEMO_SITE && <DemoStrip email={user?.email} />}
      <Outlet />
    </>
  );
}

/** Demossa roolin voi vaihtaa milloin vain, jotta reissua näkee molempien silmin. */
function DemoStrip({ email }: { email: string | undefined }) {
  const navigate = useNavigate();
  const enter = useEnter();
  const [run, busy] = useAction();
  const owner = email !== undefined && email !== 'vuokraaja@venho.example';
  const become = (who: 'vuokraaja' | 'omistaja') => run(async () => {
    if (who === 'omistaja') { await enter('/demo/owner', {}); return navigate('/omat'); }
    await enter('/auth/login', { email: 'vuokraaja@venho.example' });
    const { bookings } = await api<{ bookings: Booking[] }>('GET', '/bookings');
    const out = bookings.find((k) => k.status === 'active');
    navigate(out ? `/varaukset/${out.id}` : '/');
  });
  return (
    <div className="demo-strip">
      <p>Demo. Mitään ei voi oikeasti vuokrata.</p>
      <div className="segmented" role="group" aria-label="Kenen näkymä">
        <button type="button" aria-pressed={!owner} disabled={busy} onClick={() => owner && become('vuokraaja')}>Vuokraaja</button>
        <button type="button" aria-pressed={owner} disabled={busy} onClick={() => !owner && become('omistaja')}>Omistaja</button>
      </div>
    </div>
  );
}
