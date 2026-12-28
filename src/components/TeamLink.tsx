import Image from 'next/legacy/image';
import star from '@/components/AIGenerator/gallery/star.webp';
import headphones from '@/components/AIGenerator/gallery/headphones.webp';
import hoops from '@/components/AIGenerator/gallery/hoops.webp';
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
        className="inline-flex items-center gap-3 border-b-2 border-yellow-400 pb-1 hover:bg-yellow-100"
      >
        {source === 'home' && (
          <span className="flex -space-x-2">
            {[star, headphones, hoops].map((portrait) => (
              <span
                key={portrait.src}
                className="overflow-hidden rounded-full border border-black bg-white flex"
              >
                <Image
                  unoptimized
                  src={portrait}
                  alt=""
                  width={40}
                  height={40}
                />
              </span>
            ))}
          </span>
        )}
        {t('entry')}
        <span aria-hidden="true">{source === 'result' ? '↗' : '→'}</span>
      </Link>
    </div>
  );
}
