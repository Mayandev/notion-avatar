import { useState } from 'react';
import type { GetStaticPropsContext, GetStaticPaths } from 'next';
import Head from 'next/head';
import Image from 'next/legacy/image';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useTranslation } from 'next-i18next';
import { serverSideTranslations } from 'next-i18next/serverSideTranslations';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import FaviconLinks from '@/components/SEO/FaviconLinks';
import {
  GuideLinks,
  PhotoPair,
  PhotoStart,
} from '@/components/Studio/PhotoStart';
import star from '@/components/AIGenerator/gallery/star.webp';
import headphones from '@/components/AIGenerator/gallery/headphones.webp';
import hoops from '@/components/AIGenerator/gallery/hoops.webp';
import { guides, Guide } from '@/lib/studio';
import { choices, AvatarOptions } from '@/lib/avatar-options';
import {
  getCanonicalUrl,
  getHreflangLinks,
  getDefaultHreflangUrl,
} from '@/lib/seo';
import styles from '@/styles/Studio.module.css';

export default function GuidePage({ guide }: { guide: Guide }) {
  const { t } = useTranslation('studio');
  const { t: common } = useTranslation('common');
  const { locale } = useRouter();
  const [style, setStyle] = useState<AvatarOptions['style']>('classic');
  const path = `/${guides[guide]}`;
  const url = getCanonicalUrl(path, locale);
  const title = t(`${guide}.heading`);
  const description = t(`${guide}.body`);
  const example = guide === 'faces' ? star : headphones;
  return (
    <>
      <Head>
        <FaviconLinks />
        <title>{title} | Notion Avatar</title>
        <meta name="description" content={description} />
        <link rel="canonical" href={url} />
        {getHreflangLinks(path).map((l) => (
          <link key={l.hrefLang} rel="alternate" {...l} />
        ))}
        <link
          rel="alternate"
          hrefLang="x-default"
          href={getDefaultHreflangUrl(path)}
        />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
        <meta property="og:url" content={url} />
        <meta property="og:type" content="website" />
        <meta
          property="og:image"
          content={`https://notion-avatar.app${
            guide === 'photo' ? '/image/avatar-diff.png' : example.src
          }`}
        />
      </Head>
      <Header />
      <main className={styles.page}>
        <section className={styles.hero}>
          <div>
            <Link href="/" className={styles.brand}>
              ← {common('siteTitle')}
            </Link>
            <h1>{title}</h1>
            <p>{description}</p>
            {guide === 'style' && (
              <div
                className={styles.strokes}
                role="group"
                aria-label={common('ai.adjust.style')}
              >
                {choices.style.map((s, i) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={s === style}
                    onClick={() => setStyle(s)}
                  >
                    <svg viewBox="0 0 56 18" aria-hidden="true">
                      <path
                        d="M3 13C13 4 27 1 25 7C21 15 34 13 51 5"
                        stroke="currentColor"
                        fill="none"
                        strokeLinecap="round"
                        strokeWidth={[2.8, 1.2, 5][i]}
                      />
                    </svg>
                    {common(`ai.adjust.${s}`)}
                  </button>
                ))}
              </div>
            )}
            <div className={styles.actions}>
              {guide === 'faces' && (
                <Link className={styles.manual} href="/#editor">
                  {t('manual')} →
                </Link>
              )}
              <PhotoStart
                source={guide}
                style={guide === 'style' ? style : undefined}
              />
            </div>
            <small>{t('preview')}</small>
          </div>
          <figure className={styles.art}>
            {guide === 'photo' ? (
              <PhotoPair side />
            ) : (
              <div className={styles.lineup}>
                {[star, headphones, hoops].map((portrait, i) => (
                  <Image
                    key={portrait.src}
                    src={portrait}
                    alt={common(`ai.examples.prompt${i + 1}`)}
                    width={180}
                    height={180}
                    unoptimized
                  />
                ))}
              </div>
            )}
            <figcaption>
              {guide === 'photo'
                ? `${common('ai.examples.before')} → ${common(
                    'ai.examples.after',
                  )}`
                : t('art')}
            </figcaption>
          </figure>
        </section>
        <section className={styles.notes}>
          <div>
            <h2>{t(`${guide}.sub`)}</h2>
            <p>{t(`${guide}.tip`)}</p>
          </div>
          <div>
            <h2>{t('download')}</h2>
            <p>{t('formats')}</p>
            <Link
              href={{
                pathname: '/ai-generator',
                query: { from: guide, ...(guide === 'style' ? { style } : {}) },
                hash: 'ai-generator',
              }}
            >
              {common('ai.title')} →
            </Link>
          </div>
        </section>
        <GuideLinks current={guide} />
      </main>
      <Footer />
    </>
  );
}

export const getStaticPaths: GetStaticPaths = async ({ locales }) => ({
  paths: (locales || ['en']).flatMap((locale) =>
    Object.values(guides).map((guide) => ({ params: { guide }, locale })),
  ),
  fallback: false,
});
export async function getStaticProps({
  locale,
  params,
}: GetStaticPropsContext) {
  const guide = (Object.keys(guides) as Guide[]).find(
    (k) => guides[k] === params?.guide,
  );
  if (!guide) return { notFound: true };
  return {
    props: {
      guide,
      ...(await serverSideTranslations(locale || 'en', ['common', 'studio'])),
    },
  };
}
