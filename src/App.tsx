import { useCallback, useEffect, useState } from 'react';
import { DevHubPage } from './dev/DevHubPage';
import { HostPlayerPage } from './dev/routes/HostPlayerPage';
import { GuestTablePage } from './dev/routes/GuestTablePage';
import { AdminConsolePage } from './dev/routes/AdminConsolePage';
import { TvScreenPage } from './dev/routes/TvScreenPage';
import { DemoShowcasePage } from './dev/routes/DemoShowcasePage';
import { OnboardingPage } from './routes/OnboardingPage';

const VENUE_SLUG = 'the-brew-room';

const DEV_HUB_ROUTE_PATTERN = /^\/dev\/?$/;
const DEMO_ROUTE_PATTERN = /^\/(?:dev\/)?demo\/?$/;
const ONBOARDING_ROUTE_PATTERN = /^\/(?:onboarding|get-started)\/?$/;
const HOST_ROUTE_PATTERN = /^\/(?:dev\/)?host\/([a-z0-9][a-z0-9-]{0,62})\/?$/;
const ADMIN_ROUTE_PATTERN = /^\/(?:dev\/)?admin\/([a-z0-9][a-z0-9-]{0,62})\/?$/;
const SCREEN_ROUTE_PATTERN = /^\/(?:dev\/)?(?:screen|tv)\/([a-z0-9][a-z0-9-]{0,62})\/?$/;
const GUEST_TABLE_ROUTE_PATTERN =
  /^\/(?:dev\/)?([a-z0-9][a-z0-9-]{0,62})\/t\/([a-zA-Z0-9_-]{1,12})\/?$/;

export default function App() {
  const [pathname, setPathname] = useState(() => window.location.pathname);

  useEffect(() => {
    const onPopState = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateTo = useCallback((nextPath: string) => {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setPathname(nextPath);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  if (DEV_HUB_ROUTE_PATTERN.test(pathname)) {
    return <DevHubPage onNavigate={navigateTo} />;
  }

  if (DEMO_ROUTE_PATTERN.test(pathname)) {
    return <DemoShowcasePage onNavigate={navigateTo} />;
  }

  const adminMatch = ADMIN_ROUTE_PATTERN.exec(pathname);
  if (adminMatch) {
    return <AdminConsolePage venueSlug={adminMatch[1]} onNavigate={navigateTo} />;
  }

  const screenMatch = SCREEN_ROUTE_PATTERN.exec(pathname);
  if (screenMatch) {
    return <TvScreenPage venueSlug={screenMatch[1]} onNavigate={navigateTo} />;
  }

  const hostMatch = HOST_ROUTE_PATTERN.exec(pathname);
  if (hostMatch) {
    return (
      <HostPlayerPage
        venueSlug={hostMatch[1]}
        onNavigateHome={() => navigateTo('/dev')}
      />
    );
  }

  const guestMatch = GUEST_TABLE_ROUTE_PATTERN.exec(pathname);
  if (guestMatch) {
    return (
      <GuestTablePage
        venueSlug={guestMatch[1]}
        tableCode={guestMatch[2]}
        onNavigateHome={() => navigateTo('/')}
      />
    );
  }

  if (ONBOARDING_ROUTE_PATTERN.test(pathname) || pathname === '/' || pathname === '') {
    return <OnboardingPage venueSlug={VENUE_SLUG} onNavigate={navigateTo} />;
  }

  return <OnboardingPage venueSlug={VENUE_SLUG} onNavigate={navigateTo} />;
}
