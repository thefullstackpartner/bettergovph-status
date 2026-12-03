import { FC, useState } from 'react';
import { Link } from 'react-router-dom';
import { FlagIcon, MenuIcon, XIcon } from 'lucide-react';
import { useScope } from '../../hooks/useScope';
import { Button, Container } from '../ui';
import PrimaryNav from './PrimaryNav';
import MobileMenu from './MobileMenu';
import ScopeToggle from './ScopeToggle';

const Masthead: FC = () => {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { scopedHref } = useScope();

  return (
    <header className="border-b-2 border-b-blue-950 bg-white font-sans-ed text-ed-ink antialiased shadow-sm">
      <Container>
        <div className="grid grid-cols-[auto_1fr_auto] items-center gap-6 py-3 max-md:grid-cols-[auto_auto] max-md:justify-between max-md:gap-2 max-md:py-2.5">
          <Link
            to={scopedHref('/')}
            className="inline-flex items-center gap-2 text-ed-ink no-underline"
          >
            <img
              src="/logos/emblem-primary.webp"
              alt="BetterGov.ph emblem"
              width={32}
              height={32}
              className="h-8 w-8 shrink-0 object-contain max-md:h-7 max-md:w-7"
            />
            <span className="font-serif-ed text-xl font-bold tracking-tight text-ed-ink max-md:text-base">
              <span className="max-md:hidden">BetterGovPH </span>
              <span className="text-ed-navy">Status</span>
            </span>
          </Link>

          <div className="min-w-0 truncate border-l border-ed-rule pl-6 font-mono-ed text-[10px] uppercase leading-none tracking-[0.16em] text-ed-ink-3 max-xl:hidden">
            Monitoring essential sites for Filipinos
          </div>

          <div className="flex items-center gap-3 max-md:gap-1.5">
            <Link
              to={scopedHref('/report')}
              className="inline-flex items-center gap-1.5 whitespace-nowrap border border-ed-navy bg-ed-navy-tint px-2.5 py-1.5 font-sans-ed text-xs font-semibold text-ed-navy no-underline transition-colors hover:bg-ed-navy hover:text-white max-md:px-2 max-md:py-1 max-md:text-[11px]"
            >
              <FlagIcon size={12} />
              <span>Submit Report</span>
            </Link>
            <ScopeToggle />
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setMobileOpen(v => !v)}
              aria-label="Toggle menu"
              aria-expanded={mobileOpen}
              className="lg:hidden max-md:px-2"
            >
              {mobileOpen ? <XIcon size={16} /> : <MenuIcon size={16} />}
              <span className="max-md:hidden">Menu</span>
            </Button>
          </div>
        </div>
      </Container>
      <PrimaryNav />
      {mobileOpen && <MobileMenu onClose={() => setMobileOpen(false)} />}
    </header>
  );
};

export default Masthead;
