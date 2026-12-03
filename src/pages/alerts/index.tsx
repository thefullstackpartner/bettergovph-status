import { FC, FormEvent, useMemo, useState } from 'react';
import { BellIcon, CheckCircle2Icon, Trash2Icon } from 'lucide-react';
import {
  Button,
  Card,
  Container,
  Eyebrow,
  Notice,
  SectionHeader,
} from '../../components/ui';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { createSubscription, deleteSubscription } from '../../lib/api';
import curatedMonitors from '../../data/monitors/curated.json';
import type {
  CreateSubscriptionResponse,
  NotificationChannel,
  SubscriptionScope,
} from '../../types';

const CHANNELS: Array<{
  value: NotificationChannel;
  label: string;
  placeholder: string;
  hint: string;
}> = [
  {
    value: 'discord',
    label: 'Discord',
    placeholder: 'https://discord.com/api/webhooks/...',
    hint: 'Paste a Discord channel webhook URL.',
  },
  {
    value: 'slack',
    label: 'Slack',
    placeholder: 'https://hooks.slack.com/services/...',
    hint: 'Paste a Slack incoming webhook URL.',
  },
  {
    value: 'webhook',
    label: 'Webhook (JSON)',
    placeholder: 'https://your-service.example.com/hooks/bgovph',
    hint: 'HTTPS endpoint receiving JSON POSTs for incident.opened and incident.resolved.',
  },
  {
    value: 'telegram',
    label: 'Telegram',
    placeholder: '-1001234567890 or @channelname',
    hint: 'Numeric chat ID or @channel username (requires bot membership).',
  },
  {
    value: 'email',
    label: 'Email',
    placeholder: 'alerts@agency.gov.ph',
    hint: 'Requires email verification before alerts are delivered.',
  },
];

const CURATED_LIST = (
  curatedMonitors as Array<{ slug: string; name: string; agency: string }>
).slice().sort((a, b) => a.name.localeCompare(b.name));

const AlertsPage: FC = () => {
  useDocumentTitle(
    'Subscribe to Incident Alerts | BetterGovPH Status',
    'Get real-time outage and recovery notifications via Discord, Slack, Telegram, Webhook, or Email.'
  );

  const [channel, setChannel] = useState<NotificationChannel>('discord');
  const [target, setTarget] = useState('');
  const [secret, setSecret] = useState('');
  const [scope, setScope] = useState<SubscriptionScope>('critical');
  const [selectedSlugs, setSelectedSlugs] = useState<string[]>([]);
  const [portalQuery, setPortalQuery] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<CreateSubscriptionResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [unsubToken, setUnsubToken] = useState('');
  const [unsubStatus, setUnsubStatus] = useState<{
    tone: 'info' | 'error';
    message: string;
  } | null>(null);
  const [unsubBusy, setUnsubBusy] = useState(false);

  const channelMeta =
    CHANNELS.find(c => c.value === channel) ?? CHANNELS[0];

  const filteredPortals = useMemo(() => {
    const q = portalQuery.trim().toLowerCase();
    if (!q) return CURATED_LIST;
    return CURATED_LIST.filter(
      m =>
        m.name.toLowerCase().includes(q) ||
        m.agency.toLowerCase().includes(q) ||
        m.slug.toLowerCase().includes(q)
    );
  }, [portalQuery]);

  function toggleSlug(slug: string) {
    setSelectedSlugs(prev =>
      prev.includes(slug) ? prev.filter(s => s !== slug) : [...prev, slug]
    );
  }

  async function handleSubscribe(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setResult(null);
    try {
      const res = await createSubscription({
        channel,
        target: target.trim(),
        scope,
        slugs: scope === 'slugs' ? selectedSlugs : undefined,
        secret: channel === 'webhook' && secret.trim() ? secret.trim() : undefined,
      });
      setResult(res);
      setTarget('');
      setSecret('');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to create subscription.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUnsubscribe(e: FormEvent) {
    e.preventDefault();
    if (!unsubToken.trim()) return;
    setUnsubBusy(true);
    setUnsubStatus(null);
    try {
      await deleteSubscription(unsubToken.trim());
      setUnsubStatus({
        tone: 'info',
        message: 'Subscription removed. You will no longer receive alerts.',
      });
      setUnsubToken('');
    } catch (err) {
      setUnsubStatus({
        tone: 'error',
        message:
          err instanceof Error ? err.message : 'Failed to unsubscribe.',
      });
    } finally {
      setUnsubBusy(false);
    }
  }

  return (
    <Container narrow className="py-8">
      <div className="mb-6">
        <Eyebrow tone="navy">Incident Notifications</Eyebrow>
        <h1 className="mt-1 font-serif-ed text-3xl font-bold text-ed-ink max-md:text-2xl">
          Subscribe to Outage Alerts
        </h1>
        <p className="mt-2 font-sans-ed text-sm text-ed-ink-3">
          Receive notifications as soon as an incident opens or resolves.
          Choose a delivery channel and which portals to watch.
        </p>
      </div>

      <Card className="p-6">
        <form onSubmit={handleSubscribe} className="space-y-5">
          <div>
            <label className="block font-mono-ed text-[11px] font-semibold uppercase tracking-[0.06em] text-ed-ink-3">
              Delivery Channel
            </label>
            <div className="mt-2 flex flex-wrap gap-2">
              {CHANNELS.map(ch => (
                <Button
                  key={ch.value}
                  type="button"
                  size="sm"
                  variant={channel === ch.value ? 'solid' : 'ghost'}
                  onClick={() => {
                    setChannel(ch.value);
                    setError(null);
                  }}
                >
                  {ch.label}
                </Button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="alert-target"
              className="block font-mono-ed text-[11px] font-semibold uppercase tracking-[0.06em] text-ed-ink-3"
            >
              {channelMeta.label} Target
            </label>
            <input
              id="alert-target"
              type={channel === 'email' ? 'email' : 'text'}
              required
              value={target}
              onChange={e => setTarget(e.target.value)}
              placeholder={channelMeta.placeholder}
              className="mt-1.5 w-full border border-ed-rule bg-ed-paper px-3 py-2 font-mono-ed text-xs text-ed-ink focus:border-ed-navy focus:outline-none"
            />
            <p className="mt-1 font-sans-ed text-xs text-ed-ink-3">
              {channelMeta.hint}
            </p>
          </div>

          {channel === 'webhook' && (
            <div>
              <label
                htmlFor="webhook-secret"
                className="block font-mono-ed text-[11px] font-semibold uppercase tracking-[0.06em] text-ed-ink-3"
              >
                HMAC Signing Secret (Optional)
              </label>
              <input
                id="webhook-secret"
                type="password"
                value={secret}
                onChange={e => setSecret(e.target.value)}
                placeholder="Shared secret for X-BetterGovPH-Signature"
                className="mt-1.5 w-full border border-ed-rule bg-ed-paper px-3 py-2 font-mono-ed text-xs text-ed-ink focus:border-ed-navy focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="block font-mono-ed text-[11px] font-semibold uppercase tracking-[0.06em] text-ed-ink-3">
              Portal Scope
            </label>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant={scope === 'critical' ? 'solid' : 'ghost'}
                onClick={() => setScope('critical')}
              >
                Critical Portals Only
              </Button>
              <Button
                type="button"
                size="sm"
                variant={scope === 'all' ? 'solid' : 'ghost'}
                onClick={() => setScope('all')}
              >
                All Portals
              </Button>
              <Button
                type="button"
                size="sm"
                variant={scope === 'slugs' ? 'solid' : 'ghost'}
                onClick={() => setScope('slugs')}
              >
                Specific Portals ({selectedSlugs.length})
              </Button>
            </div>
          </div>

          {scope === 'slugs' && (
            <div className="border border-ed-rule bg-ed-paper-2 p-4">
              <input
                type="search"
                value={portalQuery}
                onChange={e => setPortalQuery(e.target.value)}
                placeholder="Filter critical portals by name or agency..."
                className="mb-3 w-full border border-ed-rule bg-ed-paper px-3 py-1.5 font-sans-ed text-xs text-ed-ink focus:border-ed-navy focus:outline-none"
              />
              <div className="grid max-h-56 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
                {filteredPortals.map(m => {
                  const checked = selectedSlugs.includes(m.slug);
                  return (
                    <label
                      key={m.slug}
                      className="flex cursor-pointer items-center gap-2 border border-transparent px-2 py-1 text-xs hover:border-ed-rule hover:bg-white"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSlug(m.slug)}
                      />
                      <span className="truncate font-sans-ed text-ed-ink">
                        {m.name}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {error && <Notice tone="error">{error}</Notice>}

          {result && (
            <Notice tone="info">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 font-semibold">
                  <CheckCircle2Icon size={14} />
                  <span>{result.message}</span>
                </div>
                <div className="font-mono-ed text-[11px]">
                  Manage / Unsubscribe Token:{' '}
                  <code className="bg-white/70 px-1.5 py-0.5 select-all">
                    {result.manageToken}
                  </code>
                </div>
              </div>
            </Notice>
          )}

          <div className="flex justify-end">
            <Button type="submit" variant="solid" disabled={submitting}>
              <BellIcon size={14} />
              <span>{submitting ? 'Subscribing...' : 'Subscribe to Alerts'}</span>
            </Button>
          </div>
        </form>
      </Card>

      <div className="mt-8">
        <SectionHeader label="Unsubscribe / Manage Token" />
        <Card className="p-5">
          <form
            onSubmit={handleUnsubscribe}
            className="flex flex-wrap items-center gap-3"
          >
            <input
              type="text"
              value={unsubToken}
              onChange={e => setUnsubToken(e.target.value)}
              placeholder="Paste your manage token to unsubscribe"
              className="min-w-[240px] flex-1 border border-ed-rule bg-ed-paper px-3 py-2 font-mono-ed text-xs text-ed-ink focus:border-ed-navy focus:outline-none"
            />
            <Button
              type="submit"
              variant="ghost"
              size="sm"
              disabled={unsubBusy || !unsubToken.trim()}
            >
              <Trash2Icon size={13} />
              <span>{unsubBusy ? 'Removing...' : 'Unsubscribe'}</span>
            </Button>
          </form>
          {unsubStatus && (
            <div className="mt-3">
              <Notice tone={unsubStatus.tone}>{unsubStatus.message}</Notice>
            </div>
          )}
        </Card>
      </div>
    </Container>
  );
};

export default AlertsPage;
