import { useEffect, useRef } from 'react';
import { useTranslation } from 'next-i18next';
import Link from 'next/link';
import { event } from '@/lib/ga';
import type { TeamSource } from '@/lib/team';

export default function TeamLink({
  source,
}: {
  source: Exclude<TeamSource, 'direct'>;
}) {
  const { t, i18n } = useTranslation('team');
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = container.current;
    if (!node || !window.IntersectionObserver) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.intersectionRatio >= 0.5)) {
          observer.disconnect();
          event({
            action: 'team_offer_view',
            params: { team_source: source, language: i18n.language },
          });
        }
      },
      { threshold: 0.5 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [source, i18n.language]);
  return (
    <div
      ref={container}
      className={
        source === 'result'
          ? 'mt-5 text-sm text-center'
          : 'max-w-3xl px-4 mx-auto mt-10 text-center'
      }
    >
      <Link
        href={{ pathname: '/team', query: { from: source } }}
        prefetch={false}
        target={source === 'result' ? '_blank' : undefined}
        rel={source === 'result' ? 'noopener' : undefined}
        onClick={() =>
          event({
            action: 'team_offer_click',
            params: { team_source: source, language: i18n.language },
          })
        }
        className="group inline-flex min-h-[44px] items-center gap-2 rounded px-2 text-sm text-neutral-600 transition-colors hover:text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
      >
        {t('entry')}
        <span
          aria-hidden="true"
          className="motion-safe:transition-transform motion-safe:group-hover:translate-x-1"
        >
          {source === 'result' ? '↗' : '→'}
        </span>
      </Link>
    </div>
  );
}
