import { FC } from 'react';
import { useScope } from '../../hooks/useScope';
import { cn } from '../../lib/utils';
import type { MonitorScope } from '../../types';

const OPTIONS: Array<{ value: MonitorScope; label: string; title: string }> = [
  {
    value: 'gov',
    label: 'GOV',
    title: 'Government Websites',
  },
  {
    value: 'bettergov',
    label: 'BGOV',
    title: 'BetterGov Projects',
  },
];

type Props = {
  className?: string;
};

const ScopeToggle: FC<Props> = ({ className }) => {
  const { scope, setScope } = useScope();

  return (
    <div
      role="group"
      aria-label="Monitor scope"
      className={cn(
        'inline-flex items-center border border-ed-rule bg-ed-paper-2 p-0.5',
        className
      )}
    >
      {OPTIONS.map(opt => {
        const active = scope === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            title={opt.title}
            aria-pressed={active}
            onClick={() => setScope(opt.value)}
            className={cn(
              'cursor-pointer whitespace-nowrap px-3 py-1.5 font-mono-ed text-[11px] font-semibold uppercase tracking-[0.08em] transition-colors',
              active
                ? 'bg-[#0038a8] text-white shadow-xs'
                : 'text-ed-ink-3 hover:bg-white hover:text-ed-navy'
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
};

export default ScopeToggle;
