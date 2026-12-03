import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Footer, Masthead } from './components/layout';
import { Container } from './components/ui';
import { ScopeProvider } from './context/ScopeContext';
import Home from './pages/Home';
import MonitorDetailPage from './pages/monitors/[slug]';
import IncidentsPage from './pages/incidents';
import ScorecardsPage from './pages/scorecards';
import AlertsPage from './pages/alerts';
import ReportPage from './pages/report';
import AboutPage from './pages/about';
import NotFound from './pages/NotFound';

const DashboardPage = lazy(() => import('./pages/dashboard'));

export function App() {
  return (
    <BrowserRouter>
      <ScopeProvider>
        <div className="flex min-h-screen flex-col bg-ed-paper text-ed-ink">
        <Masthead />
        <main className="flex-1">
          <Suspense
            fallback={
              <Container className="py-8">
                <div className="border border-ed-rule bg-ed-paper-2 p-8 font-sans-ed text-sm text-ed-ink-3">
                  Loading...
                </div>
              </Container>
            }
          >
            <Routes>
              <Route path="/" element={<DashboardPage />} />
              <Route path="/dashboard" element={<Navigate to="/" replace />} />
              <Route path="/status" element={<Home />} />
              <Route path="/monitors/:slug" element={<MonitorDetailPage />} />
              <Route path="/incidents" element={<IncidentsPage />} />
              <Route path="/scorecards" element={<ScorecardsPage />} />
              <Route path="/alerts" element={<AlertsPage />} />
              <Route path="/report" element={<ReportPage />} />
              <Route path="/about" element={<AboutPage />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </main>
        <Footer />
        </div>
      </ScopeProvider>
    </BrowserRouter>
  );
}

export default App;
