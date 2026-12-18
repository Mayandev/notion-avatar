import { useTranslation } from 'next-i18next';
import { choices, NOTE_LIMIT, hasChanges } from '@/lib/avatar-options';
import type { AvatarOptions, OptionGroup } from '@/lib/avatar-options';

interface AvatarControlsProps {
  value: AvatarOptions;
  onChange: (options: AvatarOptions) => void;
  editing: boolean;
  showNote: boolean;
}

const defaults: AvatarOptions = { style: 'classic', framing: 'shoulders' };

export default function AvatarControls({
  value,
  onChange,
  editing,
  showNote,
}: AvatarControlsProps) {
  const { t } = useTranslation('common');
  return (
    <div className="w-full space-y-2.5 md:space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xl font-bold tracking-tight">
          {t(editing ? 'ai.adjust.refine' : 'ai.adjust.title')}
        </h2>
        <button
          type="button"
          onClick={() => onChange({})}
          disabled={!hasChanges(value)}
          className="flex items-center gap-1 text-sm text-gray-700 hover:underline disabled:opacity-50 disabled:no-underline"
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3 3v5h5M3.5 8a7 7 0 1 1 1 6" />
          </svg>
          {t('ai.adjust.reset')}
        </button>
      </div>
      {editing && (
        <p className="text-sm text-gray-600">{t('ai.adjust.keepHint')}</p>
      )}
      {(Object.keys(choices) as OptionGroup[]).map((key) => {
        const defaultValue = editing ? undefined : defaults[key];
        const selected = value[key] || defaultValue;
        const items: string[] = [...choices[key]];
        if (key === 'expression') items.unshift('keep');
        return (
          <fieldset key={key} className="min-w-0">
            <legend className="text-sm font-bold mb-1 md:mb-1.5">
              {t(`ai.adjust.${key}`)}
            </legend>
            <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
              {items.map((item) => {
                const active = item === 'keep' ? !selected : selected === item;
                return (
                  <button
                    type="button"
                    key={item}
                    aria-pressed={active}
                    onClick={() =>
                      onChange({
                        ...value,
                        [key]:
                          active || item === 'keep' || item === defaultValue
                            ? undefined
                            : item,
                      })
                    }
                    className={`flex flex-col justify-center items-center gap-1 rounded-xl border-2 px-1 py-2 min-h-[42px] text-xs sm:text-sm font-medium leading-tight transition-colors focus-visible:ring-2 ring-offset-2 ring-black break-words ${
                      active
                        ? 'bg-black text-white border-black'
                        : 'bg-white border-gray-200 hover:border-black'
                    }`}
                  >
                    {key === 'style' && (
                      <svg
                        width="54"
                        height="15"
                        viewBox="0 0 54 15"
                        stroke="currentColor"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M4 11C13 5 27 1 25 6C22 13 34 11 50 4"
                          strokeWidth={
                            item === 'fine' ? 1.25 : item === 'bold' ? 5 : 2.6
                          }
                          strokeLinecap="round"
                        />
                      </svg>
                    )}
                    {t(`ai.adjust.${item}`)}
                  </button>
                );
              })}
            </div>
          </fieldset>
        );
      })}
      {showNote && (
        <div>
          <div className="flex justify-between items-center mb-1.5 gap-2">
            <label className="text-sm font-bold" htmlFor="avatar-note">
              {t('ai.adjust.note')}
            </label>
            <span className="text-xs text-gray-500 tabular-nums">
              {value.note?.length || 0} / {NOTE_LIMIT}
            </span>
          </div>
          <textarea
            id="avatar-note"
            value={value.note || ''}
            maxLength={NOTE_LIMIT}
            rows={2}
            placeholder={t('ai.adjust.example')}
            onChange={(e) => onChange({ ...value, note: e.target.value })}
            className="block w-full border-2 border-gray-200 rounded-xl px-3 py-2 text-base sm:text-sm focus:border-black outline-none resize-y"
          />
        </div>
      )}
    </div>
  );
}
