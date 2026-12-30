import { avatarTags, AvatarSource } from '@/lib/avatar-models';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'next-i18next';
import { event } from '@/lib/ga';
import styles from '@/styles/Studio.module.css';

export default function ResultOffers({
  onBuy,
  onCredits,
  busy,
  entry,
  selected,
  source,
}: {
  onBuy?: () => void;
  onCredits?: () => void;
  busy: boolean;
  selected?: 'A' | 'B';
  entry: string;
  source?: AvatarSource;
}) {
  const { t } = useTranslation('studio');
  const { t: common } = useTranslation('common');
  const node = useRef<HTMLDivElement>(null);
  const viewed = useRef(new Set<string>());
  const single = !!onBuy;
  const credits = !!onCredits;
  useEffect(() => {
    const key = selected || 'single';
    if (
      !node.current ||
      !window.IntersectionObserver ||
      viewed.current.has(key)
    )
      return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (
          !viewed.current.has(key) &&
          entries.some((e) => e.intersectionRatio >= 0.35)
        ) {
          viewed.current.add(key);
          event({
            action: 'avatar_result_offer_view',
            params: { entry, single, credits, ...avatarTags(source) },
          });
          observer.disconnect();
        }
      },
      { threshold: 0.35 },
    );
    observer.observe(node.current);
    return () => observer.disconnect();
  }, [entry, single, credits, source, selected]);
  return (
    <div className={styles.offers} ref={node}>
      {onBuy && (
        <div className={styles.offer}>
          {!selected && <h3>{t('one')}</h3>}
          <p>{t('benefits')}</p>
          <button type="button" disabled={busy} onClick={onBuy}>
            {selected
              ? t('unlockChoice', { name: selected })
              : common('ai.downloadUpgrade.buy')}{' '}
            <span aria-hidden="true">→</span>
          </button>
          <small>
            {t('once')}
            {selected && (
              <>
                {' '}
                <br />
                {t('saveOther')}
              </>
            )}
          </small>
          <details>
            <summary>{t('retention')}</summary>
            <small>{common('ai.downloadUpgrade.single')}</small>
          </details>
        </div>
      )}
      {!onBuy && onCredits && (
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
