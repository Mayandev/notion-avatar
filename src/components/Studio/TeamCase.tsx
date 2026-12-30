import Image from 'next/legacy/image';
import { useTranslation } from 'next-i18next';
import { useState } from 'react';
import { event } from '@/lib/ga';
import styles from '@/styles/Team.module.css';
import photo0 from './team-samples/photo0.webp';
import photo1 from './team-samples/photo1.webp';
import photo2 from './team-samples/photo2.webp';
import member0 from './team-samples/member0.webp';
import member1 from './team-samples/member1.webp';
import member2 from './team-samples/member2.webp';
import group from './team-samples/team.webp';

const members = [
  [photo0, member0],
  [photo1, member1],
  [photo2, member2],
];

export default function TeamCase() {
  const { t } = useTranslation('team');
  const [photos, setPhotos] = useState(false);
  const before = t('casePhotos');
  const after = t('caseAvatars');
  return (
    <section className={styles.caseStudy}>
      <div className={styles.caseHead}>
        <h2>{t('caseHeading')}</h2>
        <p>{t('caseNote')}</p>
      </div>
      <div className={styles.caseLayout}>
        <div>
          <div
            className={styles.caseSwitch}
            role="group"
            aria-label={t('caseHeading')}
          >
            {[before, after].map((label, i) => (
              <button
                type="button"
                key={label}
                aria-pressed={photos === (i === 0)}
                onClick={() => {
                  if (photos === (i === 0)) return;
                  setPhotos(i === 0);
                  event({
                    action: 'team_case_view',
                    params: { view: i === 0 ? 'photos' : 'avatars' },
                  });
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div className={styles.caseMembers}>
            {members.map(([photo, member], i) => (
              <figure key={photo.src}>
                <Image
                  src={photos ? photo : member}
                  width={190}
                  height={190}
                  objectFit="cover"
                  className={
                    !photos && i === 1 ? styles.hoodPortrait : undefined
                  }
                  alt={`${photos ? before : after} ${i + 1}`}
                  unoptimized
                />
              </figure>
            ))}
          </div>
        </div>
        <svg
          viewBox="0 0 80 42"
          width="64"
          fill="none"
          stroke="currentColor"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M4 27Q32 4 73 22 M57 6L74 22 54 33" />
        </svg>
        <figure>
          <figcaption>{t('group')}</figcaption>
          <Image src={group} alt={t('group')} unoptimized />
        </figure>
      </div>
      <a className={styles.caseLink} href="#team-start">
        {t('preview')} ↑
      </a>
    </section>
  );
}
