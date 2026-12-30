import { useState } from 'react';
import { useTranslation } from 'next-i18next';
import { event } from '@/lib/ga';
import { AvatarSource, avatarTags } from '@/lib/avatar-models';
import styles from '@/styles/Result.module.css';
import ImageComparison from './ImageComparison';

type Vote = 'up' | 'down';
type Reason = 'likeness' | 'style' | 'details' | 'other';
interface Rating {
  vote: Vote;
  reason?: Reason;
}

function Thumb({ down }: { down: boolean }) {
  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ transform: down ? 'rotate(180deg)' : undefined }}
    >
      <path d="M7 10c3-2 4-4 5-8 2.8 0 3.6 1.8 3 4.2L14.3 9h5.2c1.7 0 2.4 1.2 2 3l-2 7c-.3 1.3-1.1 2-2.6 2H11l-4-1zM3 10h4v10H3z" />
    </svg>
  );
}

export default function ResultPreview({
  image,
  original,
  source,
  entry,
  selected,
  paid,
}: {
  image: string;
  original?: string;
  source?: AvatarSource;
  entry: string;
  selected: number;
  paid: boolean;
}) {
  const { t } = useTranslation('studio');
  const { t: common } = useTranslation('common');
  const [compare, setCompare] = useState(false);
  const [ratings, setRatings] = useState<Record<number, Rating>>({});
  const current = ratings[selected];
  const tags = { entry, paid, ...avatarTags(source) };
  const rate = (vote: Vote) => {
    if (current) return;
    setRatings((prev) => ({ ...prev, [selected]: { vote } }));
    event({ action: 'avatar_feedback', params: { ...tags, rating: vote } });
  };
  const explain = (reason: Reason) => {
    if (current?.vote !== 'down' || current.reason) return;
    setRatings((prev) => ({ ...prev, [selected]: { vote: 'down', reason } }));
    event({ action: 'avatar_feedback_reason', params: { ...tags, reason } });
  };

  return (
    <div className={styles.viewer}>
      <div className={styles.frame}>
        {original && compare ? (
          <ImageComparison
            before={original}
            after={image}
            beforeLabel={common('ai.examples.before')}
            afterLabel={common('ai.examples.after')}
            hover={false}
          />
        ) : (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            key={selected}
            className={styles.portrait}
            src={image}
            alt={common('ai.title')}
          />
        )}
      </div>
      {original && (
        <button
          type="button"
          className={styles.compare}
          aria-pressed={compare}
          onClick={() => {
            if (!compare) event({ action: 'avatar_compare', params: tags });
            setCompare(!compare);
          }}
        >
          <svg
            width="17"
            height="17"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            aria-hidden="true"
          >
            <rect x="2" y="4" width="16" height="12" rx="2" />
            <path d="M10 1v18M5 7v6M7 7v6" />
          </svg>
          {t(compare ? 'showAvatar' : 'compare')}
        </button>
      )}
      <div className={styles.rating} role="group" aria-label={t('rate')}>
        <span role="status">{t(current ? 'thanks' : 'rate')}</span>
        {(['up', 'down'] as const).map((v) => (
          <button
            type="button"
            key={v}
            aria-label={t(v)}
            aria-pressed={current?.vote === v}
            disabled={!!current}
            onClick={() => rate(v)}
          >
            <Thumb down={v === 'down'} />
          </button>
        ))}
      </div>
      {current?.vote === 'down' && (
        <div className={styles.reasons}>
          {(['likeness', 'style', 'details', 'other'] as const).map((r) => (
            <button
              type="button"
              key={r}
              disabled={!!current.reason}
              aria-pressed={current.reason === r}
              onClick={() => explain(r)}
            >
              {t(`reason.${r}`)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
