import '@fontsource-variable/schibsted-grotesk';
import '@fontsource-variable/schibsted-grotesk/wght-italic.css';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router';
import { ApiError, DEMO_SITE } from './api.ts';
import { Account } from './pages/Account.tsx';
import { BoatForm } from './pages/BoatForm.tsx';
import { BoatPage } from './pages/BoatPage.tsx';
import { BookingPage } from './pages/BookingPage.tsx';
import { Bookings } from './pages/Bookings.tsx';
import { Browse } from './pages/Browse.tsx';
import { MyBoats } from './pages/MyBoats.tsx';
import { Layout, MapShell } from './shell.tsx';
import { AppState, useMe } from './state.tsx';
import './styles.css';

const queries = new QueryClient({
  defaultOptions: { queries: { staleTime: 10_000, retry: (n, err) => n < 2 && !(err instanceof ApiError && err.status >= 400 && err.status < 500) } },
});

function Private({ children }: { children: ReactNode }) {
  const { user, ready } = useMe();
  const { pathname } = useLocation();
  if (!ready) return null;
  return user ? children : <Navigate to="/tili" replace state={{ next: pathname }} />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queries}>
      <AppState>
        <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <Routes>
            <Route element={<Layout />}>
              <Route element={<MapShell />}>
                <Route index element={<Browse />} />
                <Route path="vene/:id" element={<BoatPage />} />
                <Route path="varaukset/:id" element={<Private><BookingPage /></Private>} />
                <Route path="omat" element={<Private><MyBoats /></Private>} />
                <Route path="omat/uusi" element={<Private><BoatForm /></Private>} />
                <Route path="omat/:id" element={<Private><BoatForm /></Private>} />
              </Route>
              <Route path="varaukset" element={<Private><Bookings /></Private>} />
              <Route path="tili" element={<Account />} />
              <Route path="*" element={<main className="page"><h1>Sivua ei löytynyt</h1><p><Link to="/">Siirry venekartalle</Link></p></main>} />
            </Route>
          </Routes>
        </BrowserRouter>
      </AppState>
    </QueryClientProvider>
  </StrictMode>,
);

if (DEMO_SITE) {
  // Keksityt veneet ja arvostelut eivät kuulu hakukoneisiin.
  const robots = document.createElement('meta');
  Object.assign(robots, { name: 'robots', content: 'noindex' });
  document.head.append(robots);
}
if (import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
