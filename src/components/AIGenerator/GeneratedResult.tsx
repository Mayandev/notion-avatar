import { useTranslation } from 'next-i18next';
import type { AvatarSource } from '@/lib/avatar-models';
import ResultOffers from '@/components/Studio/ResultOffers';
import ExportPanel from '@/components/Studio/ExportPanel';
import TeamLink from '@/components/TeamLink';
import styles from '@/styles/Result.module.css';
import ResultPreview from './ResultPreview';

interface GeneratedResultProps {
  source?: AvatarSource;
  original?: string;
  entry: string;
  choices: string[];
  selected: number;
  onChoose: (index: number) => void;
  onBuy?: () => void;
  onCredits?: () => void;
  busy: boolean;
  image: string;
  onDownload: () => void;
  onReset: () => void;
  remaining: number;
  freeRemaining?: number;
  isUnlimited: boolean;
  isPaidGeneration: boolean;
  onUpgradeClick: () => void;
}

export default function GeneratedResult({
  source,
  original,
  entry,
  choices,
  selected,
  onChoose,
  onBuy,
  onCredits,
  busy,
  image,
  onDownload,
  onReset,
  remaining,
  freeRemaining,
  isUnlimited,
  isPaidGeneration,
  onUpgradeClick,
}: GeneratedResultProps) {
  const { t } = useTranslation('common');
  const multiple = choices.length > 1;
  return (
    <div className={styles.result}>
      <ResultPreview
        image={image}
        original={original}
        paid={isPaidGeneration}
        selected={selected}
        source={source}
        entry={entry}
      />
      <div className={styles.actions}>
        {multiple && (
          <div
            className={styles.selector}
            role="group"
            aria-label={t('studio:choose')}
          >
            <h2>{t('studio:choose')}</h2>
            <div className={styles.choices}>
              {choices.map((src, i) => {
                const name = i === 0 ? 'A' : 'B';
                return (
                  <button
                    type="button"
                    key={name}
                    disabled={busy}
                    aria-pressed={i === selected}
                    aria-label={t('studio:version', { name })}
                    onClick={() => onChoose(i)}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src} alt="" />
                    <span>{name}</span>
                    {i === selected && <b aria-hidden="true">✓</b>}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {isPaidGeneration ? (
          <ExportPanel source={source} image={image} entry={entry} />
        ) : (
          <ResultOffers
            source={source}
            onBuy={onBuy}
            onCredits={onCredits}
            selected={multiple ? (selected === 0 ? 'A' : 'B') : undefined}
            entry={entry}
            busy={busy}
          />
        )}
        {!isPaidGeneration && !onBuy && (
          <p className={styles.hint}>{t('ai.watermarkHint')}</p>
        )}
        <button
          type="button"
          onClick={onDownload}
          disabled={busy}
          className={isPaidGeneration ? styles.save : styles.preview}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
          </svg>
          {isPaidGeneration
            ? t('studio:saveOriginal')
            : t('ai.downloadUpgrade.dismiss')}
        </button>
        {!isPaidGeneration && onBuy && onCredits && (
          <details className={styles.more}>
            <summary>{t('studio:credits')}</summary>
            <p>{t('studio:next')}</p>
            <button type="button" disabled={busy} onClick={onCredits}>
              {t('studio:credits')} →
            </button>
          </details>
        )}
      </div>
      <div className={styles.foot}>
        {!isUnlimited && (
          <div>
            {remaining > 0
              ? remaining === freeRemaining
                ? t('ai.remainingGenerations', { remaining })
                : t('ai.generationsAvailable', { count: remaining })
              : t('ai.dailyLimitUsed')}
            {remaining === 0 && (
              <button type="button" disabled={busy} onClick={onUpgradeClick}>
                {t('ai.upgrade')}
              </button>
            )}
          </div>
        )}
        {(isUnlimited || remaining > 0) && (
          <button type="button" disabled={busy} onClick={onReset}>
            ↺ {t('ai.tryAgain')}
          </button>
        )}
      </div>
      <div className={styles.team}>
        <TeamLink source="result" />
      </div>
    </div>
  );
}
