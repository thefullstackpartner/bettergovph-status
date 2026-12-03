import { FC, FormEvent, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2Icon, FlagIcon, SearchIcon } from 'lucide-react';
import {
  Button,
  Card,
  Container,
  Eyebrow,
  Notice,
} from '../../components/ui';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useScope } from '../../hooks/useScope';
import { useSummary } from '../../hooks/useSummary';
import { submitCitizenReport } from '../../lib/api';
import curatedMonitors from '../../data/monitors/curated.json';
import type { CitizenReportSummary, ReportCategory } from '../../types';

const REPORT_OPTIONS: Array<{
  value: ReportCategory;
  label: string;
  hint: string;
}> = [
  {
    value: 'login_broken',
    label: "Can't log in",
    hint: 'OTP, SSO, or account login is failing',
  },
  {
    value: 'form_payment_error',
    label: 'Form / Payment error',
    hint: 'Submission, checkout, or e-payment is broken',
  },
  {
    value: 'very_slow',
    label: 'Very slow',
    hint: 'Pages or transactions take unusually long',
  },
  {
    value: 'down_for_me',
    label: 'Down for me',
    hint: 'Portal will not load from my connection',
  },
];

const FALLBACK_MONITORS = (
  curatedMonitors as Array<{ slug: string; name: string; agency: string }>
).map(m => ({ slug: m.slug, name: m.name, agency: m.agency }));

const ReportPage: FC = () => {
  useDocumentTitle(
    'Submit an Issue Report | BetterGovPH Status',
    'Anonymously report login, OTP, form, payment, or connectivity issues for monitored Philippine government portals.'
  );

  const { scopedHref } = useScope();
  const [searchParams] = useSearchParams();
  const initialSlug = searchParams.get('slug') ?? '';
  const { data: summary } = useSummary();

  const monitors = useMemo(() => {
    const list = summary?.monitors?.length
      ? summary.monitors.map(m => ({
          slug: m.slug,
          name: m.name,
          agency: m.agency,
        }))
      : FALLBACK_MONITORS;
    return list.slice().sort((a, b) => a.name.localeCompare(b.name));
  }, [summary]);

  const [query, setQuery] = useState('');
  const [selectedSlug, setSelectedSlug] = useState(initialSlug);
  const [category, setCategory] = useState<ReportCategory>('down_for_me');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<{
    slug: string;
    name: string;
    counts: CitizenReportSummary;
  } | null>(null);

  const filteredMonitors = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return monitors;
    return monitors.filter(
      m =>
        m.name.toLowerCase().includes(q) ||
        m.agency.toLowerCase().includes(q) ||
        m.slug.toLowerCase().includes(q)
    );
  }, [monitors, query]);

  const selectedMonitor = monitors.find(m => m.slug === selectedSlug);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!selectedSlug) {
      setError('Please select a portal first.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setSubmitted(null);
    try {
      const res = await submitCitizenReport(selectedSlug, category);
      setSubmitted({
        slug: selectedSlug,
        name: selectedMonitor?.name ?? selectedSlug,
        counts: res.citizenReports,
      });
      setSelectedSlug('');
      setQuery('');
      setCategory('down_for_me');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to submit report.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Container narrow className="py-8">
      <div className="mb-6">
        <Eyebrow tone="navy">Citizen Issue Reports</Eyebrow>
        <h1 className="mt-1 font-serif-ed text-3xl font-bold text-ed-ink max-md:text-2xl">
          Submit a Portal Issue Report
        </h1>
        <p className="mt-2 font-sans-ed text-sm text-ed-ink-3">
          Automated checks only test homepage reachability. Let others know if
          login, OTP, forms, or payments are broken. Reports are anonymous (no
          personal data stored).
        </p>
      </div>

      <Card className="p-6">
        {submitted ? (
          <div className="space-y-4 py-2">
            <div className="flex items-start gap-3">
              <CheckCircle2Icon
                size={22}
                className="mt-0.5 shrink-0 text-emerald-700"
              />
              <div>
                <h2 className="font-serif-ed text-xl font-bold text-ed-ink">
                  Report submitted for {submitted.name}
                </h2>
                <p className="mt-1 font-sans-ed text-sm text-ed-ink-3">
                  Thank you for helping track real-world portal issues. Recent
                  community reports for this portal: 1h:{' '}
                  <strong className="text-ed-ink">
                    {submitted.counts.count1h}
                  </strong>{' '}
                  · 24h:{' '}
                  <strong className="text-ed-ink">
                    {submitted.counts.count24h}
                  </strong>
                  .
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 border-t border-ed-rule pt-4">
              <Link
                to={scopedHref(`/monitors/${submitted.slug}`)}
                className="inline-flex items-center gap-1.5 border border-ed-navy bg-ed-navy px-4 py-2 font-sans-ed text-xs font-semibold text-white no-underline transition-colors hover:bg-[#002b82]"
              >
                <span>View {submitted.name} status</span>
              </Link>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSubmitted(null)}
              >
                <FlagIcon size={13} />
                <span>Report another portal</span>
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-6">
            <div>
              <label
                htmlFor="portal-search"
                className="block font-mono-ed text-[11px] font-semibold uppercase tracking-[0.06em] text-ed-ink-3"
              >
                1. Select Portal
              </label>
              <div className="relative mt-2">
                <SearchIcon
                  size={14}
                  className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ed-ink-3"
                />
                <input
                  id="portal-search"
                  type="search"
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                  placeholder="Search by portal name, agency, or slug (e.g. BIR, Pag-IBIG, DFA)..."
                  className="w-full border border-ed-rule bg-ed-paper py-2 pr-3 pl-9 font-sans-ed text-xs text-ed-ink focus:border-ed-navy focus:outline-none"
                />
              </div>

              <div className="mt-2 max-h-56 overflow-y-auto border border-ed-rule bg-ed-paper-2">
                {filteredMonitors.length === 0 ? (
                  <div className="p-4 text-center font-sans-ed text-xs text-ed-ink-3">
                    No matching portals found.
                  </div>
                ) : (
                  filteredMonitors.slice(0, 60).map(m => {
                    const active = selectedSlug === m.slug;
                    return (
                      <button
                        key={m.slug}
                        type="button"
                        onClick={() => {
                          setSelectedSlug(m.slug);
                          setError(null);
                        }}
                        className={`flex w-full items-center justify-between gap-2 border-b border-ed-rule/60 px-3 py-2 text-left text-xs last:border-b-0 ${
                          active
                            ? 'bg-ed-navy text-white'
                            : 'text-ed-ink hover:bg-ed-navy-tint'
                        }`}
                      >
                        <span className="font-semibold">{m.name}</span>
                        <span
                          className={`truncate font-mono-ed text-[10px] ${
                            active ? 'text-white/80' : 'text-ed-ink-3'
                          }`}
                        >
                          {m.agency}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
              {selectedMonitor && (
                <div className="mt-2 font-mono-ed text-[11px] text-ed-navy">
                  Selected: <strong>{selectedMonitor.name}</strong> (
                  {selectedMonitor.agency})
                </div>
              )}
            </div>

            <div>
              <div className="font-mono-ed text-[11px] font-semibold uppercase tracking-[0.06em] text-ed-ink-3">
                2. What is not working?
              </div>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {REPORT_OPTIONS.map(opt => {
                  const active = category === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setCategory(opt.value)}
                      className={`flex flex-col items-start border p-3 text-left transition-colors ${
                        active
                          ? 'border-ed-navy bg-ed-navy-tint'
                          : 'border-ed-rule bg-ed-paper-2 hover:border-ed-navy'
                      }`}
                    >
                      <span className="font-sans-ed text-sm font-semibold text-ed-ink">
                        {opt.label}
                      </span>
                      <span className="mt-0.5 font-sans-ed text-xs text-ed-ink-3">
                        {opt.hint}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {error && <Notice tone="error">{error}</Notice>}

            <div className="flex justify-end">
              <Button
                type="submit"
                variant="solid"
                disabled={submitting || !selectedSlug}
              >
                <FlagIcon size={14} />
                <span>{submitting ? 'Submitting...' : 'Submit Report'}</span>
              </Button>
            </div>
          </form>
        )}
      </Card>
    </Container>
  );
};

export default ReportPage;
