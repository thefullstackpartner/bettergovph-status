import { FC } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useScope } from '../../hooks/useScope';
import { Container } from '../ui';
import { cn } from '../../lib/utils';

const NAV_ITEMS = [
  { label: 'Dashboard', href: '/' },
  { label: 'Status Overview', href: '/status' },
  { label: 'Incidents', href: '/incidents' },
  { label: 'Scorecards', href: '/scorecards' },
  { label: 'Alerts', href: '/alerts' },
  { label: 'About & Methodology', href: '/about' },
];

const PrimaryNav: FC = () => {
  const { pathname } = useLocation();
  const { scopedHref } = useScope();

  return (
    <nav className="border-t border-ed-rule bg-white max-lg:hidden" aria-label="Primary">
      <Container className="flex flex-wrap items-stretch justify-start">
        {NAV_ITEMS.map(item => {
          const active =
            item.href === '/'
              ? pathname === '/' || pathname === '/dashboard'
              : item.href === '/status'
                ? pathname === '/status' || pathname.startsWith('/monitors')
                : pathname.startsWith(item.href);

          return (
            <Link
              key={item.href}
              to={scopedHref(item.href)}
              className={cn(
                'inline-flex items-center whitespace-nowrap px-5 py-3 font-serif-ed text-base font-semibold text-ed-ink-2 no-underline transition-colors hover:bg-ed-navy-tint hover:text-ed-navy',
                active && 'bg-ed-navy-tint text-ed-navy'
              )}
            >
              {item.label}
            </Link>
          );
        })}
      </Container>
    </nav>
  );
};

export default PrimaryNav;
