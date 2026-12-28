import { useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import Image from 'next/legacy/image';
import { useTranslation } from 'next-i18next';
import { useRouter } from 'next/router';
import type { AvatarOptions } from '@/lib/avatar-options';
import { event } from '@/lib/ga';
import { saveDraft, clearDraft, Entry, guides, Guide } from '@/lib/studio';
import { preparePhoto } from '@/lib/prepare-photo';
import curls from '@/components/AIGenerator/gallery/curls.webp';
import profile from '@/components/AIGenerator/gallery/profile.webp';
import styles from '@/styles/Studio.module.css';

export function PhotoPair({ side = false }: { side?: boolean }) {
  const { t } = useTranslation('common');
  const src = `https://uclqvnpqvartezdtmgpn.supabase.co/storage/v1/object/public/static-resource/ai-image-demo${
    side ? 2 : 3
  }-original.png`;
  return (
    <div className={styles.pair}>
      <div>
        <Image
          unoptimized
          layout="fill"
          objectFit="cover"
          alt={t('ai.examples.before')}
          src={src}
        />
      </div>
      <svg
        viewBox="0 0 58 36"
        fill="none"
        stroke="currentColor"
        strokeWidth="3.7"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M3 26 Q21 4 51 17 M40 5 L53 18 L36 25" />
      </svg>
      <div>
        <Image
          unoptimized
          layout="fill"
          objectFit="cover"
          alt={t('ai.examples.after')}
          src={side ? profile : curls}
        />
      </div>
    </div>
  );
}

export function PhotoStart({
  source,
  style,
}: {
  source: Entry;
  style?: AvatarOptions['style'];
}) {
  const { t } = useTranslation('studio');
  const { t: common } = useTranslation('common');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const container = useRef<HTMLDivElement>(null);
  const language = router.locale || 'en';
  useEffect(() => {
    const node = container.current;
    if (!node || !window.IntersectionObserver) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.intersectionRatio >= 0.5)) {
          observer.disconnect();
          event({
            action: 'photo_entry_view',
            params: { entry: source, language },
          });
        }
      },
      { threshold: 0.5 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [source, language]);
  async function choose(file: File) {
    setError('');
    if (file.size > 2 * 1024 * 1024) {
      setError(common('ai.uploadErrorFileSize'));
      return;
    }
    setBusy(true);
    let photo;
    try {
      photo = await preparePhoto(file, 650000);
    } catch {
      setError(common('ai.uploadErrorNotImage'));
      setBusy(false);
      return;
    }
    try {
      saveDraft(photo, source, style);
      event({ action: 'photo_selected', params: { entry: source, language } });
      const ok = await router.push({
        pathname: '/ai-generator',
        query: { from: source, ...(style ? { style } : {}) },
        hash: 'ai-generator',
      });
      if (!ok) throw new Error('Navigation cancelled');
    } catch {
      clearDraft();
      setBusy(false);
      setError(t('handoffError'));
    }
  }
  return (
    <div className={styles.start} ref={container}>
      <label className={styles.pick}>
        <svg
          aria-hidden="true"
          width="20"
          height="20"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        >
          <path d="M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4M12 15V3m-6 6 6-6 6 6" />
        </svg>
        {busy ? '…' : t('upload')}
        <input
          disabled={busy}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onClick={() =>
            event({
              action: 'photo_entry_click',
              params: { entry: source, language },
            })
          }
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) choose(file);
          }}
        />
      </label>
      {error && (
        <p role="alert">
          {error}{' '}
          <Link href="/ai-generator#ai-generator">{common('ai.title')} →</Link>
        </p>
      )}
    </div>
  );
}
export function HomeEntry() {
  const { t } = useTranslation('studio');
  return (
    <section className={styles.home} aria-label={t('home')}>
      <PhotoPair />
      <div className={styles.message}>
        <h1>{t('home')}</h1>
        <p>{t('preview')}</p>
      </div>
      <PhotoStart source="home" />
    </section>
  );
}
export function GuideLinks({ current }: { current?: Guide }) {
  const { t } = useTranslation('studio');
  return (
    <nav className={styles.guides} aria-label={t('guides')}>
      {(Object.keys(guides) as Guide[])
        .filter((id) => id !== current)
        .map((id) => (
          <Link
            key={id}
            href={`/${guides[id]}`}
            prefetch={false}
            onClick={() =>
              event({ action: 'guide_click', params: { guide: id } })
            }
          >
            {t(`${id}.short`)} <span aria-hidden="true">↗</span>
          </Link>
        ))}
    </nav>
  );
}
