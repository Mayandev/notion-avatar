import { useEffect, useRef } from 'react';
import { useTranslation } from 'next-i18next';
import { event } from '@/lib/ga';
import styles from '@/styles/Studio.module.css';

export default function ResultOffers({
  onBuy,
  onCredits,
  busy,
  entry,
}: {
  onBuy?: () => void;
  onCredits?: () => void;
  busy: boolean;
  entry: string;
}) {
  const { t } = useTranslation('studio');
  const { t: common } = useTranslation('common');
  const node = useRef<HTMLDivElement>(null);
  const single = !!onBuy;
  const credits = !!onCredits;
  useEffect(() => {
    if (!node.current || !window.IntersectionObserver) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.intersectionRatio >= 0.35)) {
          event({
            action: 'avatar_result_offer_view',
            params: { entry, single, credits },
          });
          observer.disconnect();
        }
      },
      { threshold: 0.35 },
    );
    observer.observe(node.current);
    return () => observer.disconnect();
  }, [entry, single, credits]);
  return (
    <div className={styles.offers} ref={node}>
      {onBuy && (
        <div className={styles.offer}>
          <h3>{t('one')}</h3>
          <p>{t('benefits')}</p>
          <button type="button" disabled={busy} onClick={onBuy}>
            {common('ai.downloadUpgrade.buy')} →
          </button>
          <small>{common('ai.downloadUpgrade.single')}</small>
        </div>
      )}
      {onCredits && (
        <div className={styles.pack}>
          <button type="button" disabled={busy} onClick={onCredits}>
            {t('credits')} →
          </button>
          <small>{t('next')}</small>
        </div>
      )}
    </div>
  );
}
