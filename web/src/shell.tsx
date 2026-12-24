import { createContext, useContext, useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import type { LatLng } from '../../shared/geo.ts';
import { DEMO_SITE } from './api.ts';
import { ChartMap, type Scene } from './map/ChartMap.tsx';
import { useLiveUpdates, useMe } from './state.tsx';
import { Icon } from './ui.tsx';

interface MapContext { setScene: (s: Scene) => void; me: LatLng | null }
const Context = createContext<MapContext>({ setScene: () => {}, me: null });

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
      <div className="split">
        <section className="map-area" aria-label="Kartta"><ChartMap scene={scene} me={me} onMe={setMe} /></section>
        <main className="panel" key={pathname}><Outlet /></main>
      </div>
    </Context>
  );
}

export function Layout() {
  useLiveUpdates();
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
      {DEMO_SITE && <p className="demo-strip">Demo: veneet ja lukot ovat keksittyjä. Mitään ei voi oikeasti vuokrata.</p>}
      <Outlet />
    </>
  );
}
