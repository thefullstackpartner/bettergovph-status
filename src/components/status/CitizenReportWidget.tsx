import { FC, useState } from 'react';
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  FlagIcon,
  XIcon,
} from 'lucide-react';
import { Button, Card, Notice } from '../ui';
import { submitCitizenReport } from '../../lib/api';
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

const SPIKE_THRESHOLD_1H = 3;

interface CitizenReportWidgetProps {
  slug: string;
  initialSummary?: CitizenReportSummary;
}

const CitizenReportWidget: FC<CitizenReportWidgetProps> = ({
  slug,
  initialSummary,
}) => {
  const [summary, setSummary] = useState<CitizenReportSummary>(
    initialSummary ?? {
      count1h: 0,
      count24h: 0,
      byCategory1h: {},
      byCategory24h: {},
    }
  );
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState<ReportCategory | null>(null);
  const [feedback, setFeedback] = useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);

  const hasSpike = summary.count1h >= SPIKE_THRESHOLD_1H;

  async function handleSubmit(category: ReportCategory) {
    setSubmitting(category);
    setFeedback(null);
    try {
      const res = await submitCitizenReport(slug, category);
      setSummary(res.citizenReports);
      setFeedback({
        tone: 'success',
        message: 'Thank you — your anonymous issue report was recorded.',
      });
      setOpen(false);
    } catch (err) {
      setFeedback({
        tone: 'error',
        message:
          err instanceof Error ? err.message : 'Unable to submit report.',
      });
    } finally {
      setSubmitting(null);
    }
  }

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-serif-ed text-base font-bold text-ed-ink">
              Is it broken for you?
            </h2>
            {hasSpike && (
              <span className="inline-flex items-center gap-1 border border-amber-300 bg-amber-50 px-2 py-0.5 font-mono-ed text-[10px] font-semibold uppercase tracking-[0.06em] text-amber-800">
                <AlertTriangleIcon size={11} />
                <span>{summary.count1h} reports in last hour</span>
              </span>
            )}
          </div>
          <p className="mt-1 font-sans-ed text-xs text-ed-ink-3">
            Automated checks only test reachability. Report login, OTP, form,
            or payment failures anonymously (no personal data stored).
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="text-right font-mono-ed text-[11px] text-ed-ink-3">
            <div>
              1h:{' '}
              <span className="font-semibold text-ed-ink">
                {summary.count1h}
              </span>{' '}
              · 24h:{' '}
              <span className="font-semibold text-ed-ink">
                {summary.count24h}
              </span>
            </div>
          </div>
          <Button
            type="button"
            variant={open ? 'ghost' : 'solid'}
            size="sm"
            disabled={feedback?.tone === 'success'}
            onClick={() => {
              setOpen(prev => !prev);
              setFeedback(null);
            }}
          >
            {feedback?.tone === 'success' ? (
              <>
                <CheckCircle2Icon size={13} />
                <span>Reported</span>
              </>
            ) : open ? (
              <>
                <XIcon size={13} />
                <span>Close</span>
              </>
            ) : (
              <>
                <FlagIcon size={13} />
                <span>Report an issue</span>
              </>
            )}
          </Button>
        </div>
      </div>

      {feedback && (
        <div className="mt-3">
          <Notice tone={feedback.tone === 'success' ? 'info' : 'error'}>
            <span className="inline-flex items-center gap-1.5">
              {feedback.tone === 'success' && <CheckCircle2Icon size={14} />}
              <span>{feedback.message}</span>
            </span>
          </Notice>
        </div>
      )}

      {open && (
        <div className="mt-4 border-t border-ed-rule pt-4">
          <div className="mb-2 font-mono-ed text-[11px] uppercase tracking-[0.06em] text-ed-ink-3">
            Select what is not working
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {REPORT_OPTIONS.map(opt => {
              const count = summary.byCategory24h[opt.value] ?? 0;
              const isBusy = submitting === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  disabled={submitting !== null}
                  onClick={() => handleSubmit(opt.value)}
                  className="flex flex-col items-start border border-ed-rule bg-ed-paper-2 p-3 text-left transition-colors hover:border-ed-navy hover:bg-ed-navy-tint disabled:opacity-50"
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="font-sans-ed text-sm font-semibold text-ed-ink">
                      {isBusy ? 'Submitting...' : opt.label}
                    </span>
                    {count > 0 && (
                      <span className="font-mono-ed text-[10px] text-ed-ink-3">
                        {count} today
                      </span>
                    )}
                  </div>
                  <span className="mt-0.5 font-sans-ed text-xs text-ed-ink-3">
                    {opt.hint}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </Card>
  );
};

export default CitizenReportWidget;
