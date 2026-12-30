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
import {
  getCanonicalUrl,
  getHreflangLinks,
  getDefaultHreflangUrl,
} from '@/lib/seo';
import styles from '@/styles/Studio.module.css';

const samples = [star, headphones, hoops];

function ProfileExample() {
  const [active, setActive] = useState(0);
  const { t } = useTranslation('studio');
  const { t: common } = useTranslation('common');
  return (
    <>
      <div className={styles.sizes}>
        {[32, 64, 128].map((size) => (
          <div key={size}>
            <Image
              src={samples[active]}
              width={size}
              height={size}
              unoptimized
              alt=""
            />
            <span>{size} px</span>
          </div>
        ))}
      </div>
      <div
        className={styles.sampleSwitch}
        role="group"
        aria-label={t('trySample')}
      >
        {samples.map((sample, i) => (
          <button
            key={sample.src}
            type="button"
            aria-pressed={active === i}
            onClick={() => setActive(i)}
          >
            <Image
              src={sample}
              width={50}
              height={50}
              unoptimized
              alt={common(`ai.examples.prompt${i + 1}`)}
            />
          </button>
        ))}
      </div>
    </>
  );
}

export default function GuidePage({ guide }: { guide: Guide }) {
  const { t } = useTranslation('studio');
  const { t: common } = useTranslation('common');
  const { locale } = useRouter();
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
            <div className={styles.actions}>
              {(guide === 'faces' || guide === 'profile') && (
                <Link className={styles.manual} href="/#editor">
                  {t('manual')} →
                </Link>
              )}
              <PhotoStart source={guide} />
            </div>
            <small>{t('preview')}</small>
          </div>
          <figure
            className={`${styles.art} ${
              guide === 'profile' ? styles.profile : ''
            }`}
          >
            {guide === 'profile' ? (
              <ProfileExample />
            ) : guide === 'photo' ? (
              <PhotoPair side />
            ) : (
              <div className={styles.lineup}>
                {samples.map((portrait, i) => (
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
              {guide === 'profile'
                ? t('trySample')
                : guide === 'photo'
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
                query: { from: guide },
                hash: 'ai-generator',
              }}
            >
              {common('ai.title')} →
            </Link>
          </div>
        </section>
        {guide === 'style' && (
          <section className={styles.promptList}>
            <h2>{common('ai.examples.textTitle')}</h2>
            {samples.map((portrait, i) => (
              <div key={portrait.src}>
                <Image
                  src={portrait}
                  alt=""
                  width={85}
                  height={85}
                  unoptimized
                />
                <p>{common(`ai.examples.prompt${i + 1}`)}</p>
                <Link
                  href={{
                    pathname: '/ai-generator',
                    query: { from: guide, preset: i + 1 },
                    hash: 'ai-generator',
                  }}
                >
                  {common('ai.examples.apply')} →
                </Link>
              </div>
            ))}
          </section>
        )}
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
