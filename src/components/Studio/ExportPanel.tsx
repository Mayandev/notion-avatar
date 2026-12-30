import { avatarTags, AvatarSource } from '@/lib/avatar-models';
import { useState, useEffect } from 'react';
import { useTranslation } from 'next-i18next';
import { event } from '@/lib/ga';
import { exportPng } from '@/lib/avatar-export';
import styles from '@/styles/Studio.module.css';

export default function ExportPanel({
  image,
  entry,
  source,
}: {
  image: string;
  entry: string;
  source?: AvatarSource;
}) {
  const { t } = useTranslation('studio');
  const [transparent, setTransparent] = useState(true);
  const [edge, setEdge] = useState(512);
  const [rendered, setRendered] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setRendered('');
    setFailed(false);
    exportPng(image, edge, transparent)
      .then((result) => {
        if (active) setRendered(result);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [image, edge, transparent]);
  return (
    <section className={styles.export}>
      <h3>{t('export')}</h3>
      <div className={styles.settings}>
        <div className={styles.checkers}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {rendered && <img src={rendered} alt={t('export')} />}
        </div>
        <div>
          <div className={styles.buttons}>
            {[256, 512, 0].map((n) => (
              <button
                type="button"
                key={n}
                aria-pressed={n === edge}
                onClick={() => setEdge(n)}
              >
                {n ? `${n} px` : t('original')}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 my-3">
            <input
              type="checkbox"
              checked={transparent}
              onChange={(e) => setTransparent(e.target.checked)}
            />
            {t('transparent')}
          </label>
          {failed ? (
            <span role="alert">{t('exportError')}</span>
          ) : rendered ? (
            <a
              download={`avatar-${edge || 'original'}-${
                transparent ? 'transparent' : 'white'
              }.png`}
              href={rendered}
              onClick={() =>
                event({
                  action: 'avatar_download',
                  params: {
                    ...avatarTags(source),
                    paid: true,
                    entry,
                    edge: edge || 'original',
                    transparent,
                  },
                })
              }
            >
              ↓ {t('save')}
            </a>
          ) : (
            <span>…</span>
          )}
        </div>
      </div>
    </section>
  );
}
