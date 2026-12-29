import ResultOffers from '@/components/Studio/ResultOffers';
import ExportPanel from '@/components/Studio/ExportPanel';
import TeamLink from '@/components/TeamLink';
import { useTranslation } from 'next-i18next';

interface GeneratedResultProps {
  entry: string;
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
  entry,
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

  return (
    <div className="w-full grid gap-5 md:grid-cols-2 items-center">
      <div className="flex flex-col items-center min-w-0">
        <div className="w-full max-w-xs aspect-square bg-white rounded-2xl shadow-lg border-3 border-black overflow-hidden">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={image}
            alt={t('ai.title')}
            className="w-full h-full object-contain p-2"
          />
        </div>
      </div>
      <div className="flex flex-col items-center min-w-0">
        {isPaidGeneration ? (
          <ExportPanel image={image} entry={entry} />
        ) : (
          <ResultOffers
            onBuy={onBuy}
            onCredits={onCredits}
            entry={entry}
            busy={busy}
          />
        )}
        {!isPaidGeneration && !onBuy && (
          <p className="text-xs text-gray-600 mt-4 text-center">
            {t('ai.watermarkHint')}
          </p>
        )}
        <button
          type="button"
          onClick={onDownload}
          className="w-full mt-5 py-3 px-2 rounded-full bg-black text-white font-bold hover:bg-gray-800 transition-colors flex items-center justify-center gap-2 shadow-md"
        >
          <svg
            className="shrink-0"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="7 10 12 15 17 10" />
            <line x1="12" y1="15" x2="12" y2="3" />
          </svg>
          {!isPaidGeneration && onBuy
            ? t('ai.downloadUpgrade.dismiss')
            : isPaidGeneration
            ? t('studio:saveOriginal')
            : t('ai.download')}
        </button>

        {!isUnlimited && (
          <div className="mt-4 text-center text-sm text-gray-600">
            {remaining > 0
              ? remaining === freeRemaining
                ? t('ai.remainingGenerations', { remaining })
                : t('ai.generationsAvailable', { count: remaining })
              : t('ai.dailyLimitUsed')}
            {remaining === 0 && (
              <button
                type="button"
                onClick={onUpgradeClick}
                className="ml-2 underline font-bold"
              >
                {t('ai.upgrade')}
              </button>
            )}
          </div>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={onReset}
          className="mt-4 text-sm underline text-gray-600 hover:text-black"
        >
          {t('ai.tryAgain')}
        </button>
      </div>
      <div className="md:col-span-2">
        <TeamLink source="result" />
      </div>
    </div>
  );
}
