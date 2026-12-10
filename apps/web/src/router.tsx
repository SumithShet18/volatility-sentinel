import { Suspense, lazy, type ReactNode } from 'react';
import { createBrowserRouter } from 'react-router';
import { App } from './App';
import { Loading } from './components/AsyncState';

// Every route is a separate chunk, so the first paint only carries the shell
// and the page the visitor asked for.
const OverviewPage = lazy(() => import('./pages/OverviewPage'));
const InvestigationsPage = lazy(() => import('./pages/InvestigationsPage'));
const CaseFilePage = lazy(() => import('./pages/CaseFilePage'));
const MarketPage = lazy(() => import('./pages/MarketPage'));
const ReplayPage = lazy(() => import('./pages/ReplayPage'));
const EvidencePage = lazy(() => import('./pages/EvidencePage'));
const HowItWorksPage = lazy(() => import('./pages/HowItWorksPage'));

function page(node: ReactNode) {
  return <Suspense fallback={<Loading />}>{node}</Suspense>;
}

function NotFound() {
  return (
    <div className="surface mx-auto max-w-lg p-6 text-center">
      <h1 className="text-lg font-semibold text-fg">That page does not exist</h1>
      <p className="mt-1 text-sm text-muted">
        The link may be old. Start from the overview to find what you were looking for.
      </p>
    </div>
  );
}

export const router = createBrowserRouter([
  {
    path: '/',
    element: <App />,
    children: [
      { index: true, element: page(<OverviewPage />) },
      { path: 'investigations', element: page(<InvestigationsPage />) },
      { path: 'investigations/:id', element: page(<CaseFilePage />) },
      { path: 'market', element: page(<MarketPage />) },
      { path: 'market/:symbol', element: page(<MarketPage />) },
      { path: 'replay', element: page(<ReplayPage />) },
      { path: 'evidence', element: page(<EvidencePage />) },
      { path: 'how-it-works', element: page(<HowItWorksPage />) },
      { path: '*', element: <NotFound /> },
    ],
  },
]);
