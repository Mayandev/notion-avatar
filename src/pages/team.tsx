import { useEffect, useRef } from 'react';
import { GetStaticPropsContext } from 'next';
import Head from 'next/head';
import Image from 'next/legacy/image';
import TeamCase from '@/components/Studio/TeamCase';
import TeamStudio from '@/components/TeamStudio';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/router';
import { useTranslation } from 'next-i18next';
import { serverSideTranslations } from 'next-i18next/serverSideTranslations';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import FaviconLinks from '@/components/SEO/FaviconLinks';
import star from '@/components/AIGenerator/gallery/star.webp';
import headphones from '@/components/AIGenerator/gallery/headphones.webp';
import hoops from '@/components/AIGenerator/gallery/hoops.webp';
import {
  getCanonicalUrl,
  getHreflangLinks,
  getDefaultHreflangUrl,
} from '@/lib/seo';
import { event } from '@/lib/ga';
import { teamSource } from '@/lib/team';
import styles from '@/styles/Team.module.css';

const teamMembers = [
  { name: 'Alex', portrait: star },
  { name: 'Kai', portrait: headphones },
  { name: 'Sam', portrait: hoops },
];

function TeamExample() {
  const { t } = useTranslation('team');
  return (
    <figure className={styles.example}>
      <div className={styles.sheet}>
        <div className={styles.caption}>
          <span aria-hidden="true">✳︎</span> Pine Studio
        </div>
        <div className="grid grid-cols-3 gap-2">
          {teamMembers.map(({ name, portrait }) => (
            <div key={name} className="text-center">
              <div className="relative aspect-square">
                <Image
                  src={portrait}
                  alt=""
                  layout="fill"
                  objectFit="contain"
                  unoptimized
                  priority
                />
              </div>
              <span className={styles.person}>{name}</span>
            </div>
          ))}
        </div>
      </div>
      <figcaption>{t('example')}</figcaption>
    </figure>
  );
}

export default function TeamPage() {
  const { t } = useTranslation('team');
  const router = useRouter();
  const locale = router.locale || 'en';
  const source = teamSource(router.query.from);
  const { user, isLoading } = useAuth();
  const orderId =
    typeof router.query.order === 'string' ? router.query.order : '';
  const cancelId =
    typeof router.query.cancel === 'string' ? router.query.cancel : '';
  const tracked = useRef(false);
  useEffect(() => {
    if (router.isReady && !tracked.current) {
      tracked.current = true;
      event({
        action: 'team_page_view',
        params: { team_source: source, language: locale },
      });
    }
  }, [router.isReady, source, locale]);
  const canonical = getCanonicalUrl('/team', locale);
  return (
    <>
      <Head>
        <FaviconLinks />
        <title>{t('title')}</title>
        <meta name="description" content={t('intro')} />
        <meta property="og:title" content={t('title')} />
        <meta property="og:description" content={t('intro')} />
        <meta property="og:url" content={canonical} />
        <link rel="canonical" href={canonical} />
        {getHreflangLinks('/team').map((link) => (
          <link key={link.hrefLang} rel="alternate" {...link} />
        ))}
        <link
          rel="alternate"
          hrefLang="x-default"
          href={getDefaultHreflangUrl('/team')}
        />
      </Head>
      <Header />
      <main className={styles.main}>
        <div
          id="team-start"
          className={orderId ? styles.delivery : styles.hero}
        >
          <div className={styles.intro}>
            <span className={styles.badge}>{t('badge')}</span>
            <h1>{t(orderId ? 'order' : 'headline')}</h1>
            {!orderId && <p>{t('intro')}</p>}
          </div>
          <TeamStudio
            key={JSON.stringify([user?.id, orderId, cancelId])}
            owner={user?.id}
            loading={isLoading || !router.isReady}
            orderId={orderId}
            cancelId={cancelId}
          >
            {!orderId && <TeamExample />}
          </TeamStudio>
        </div>
        {!orderId && <TeamCase />}
        <section className={styles.steps}>
          <h2>{t('how')}</h2>
          <ol>
            {['collect', 'make', 'export'].map((step, i) => (
              <li key={step}>
                <b>0{i + 1}</b>
                <span>{t(step)}</span>
              </li>
            ))}
          </ol>
        </section>
      </main>
      <Footer />
    </>
  );
}

export async function getStaticProps({ locale }: GetStaticPropsContext) {
  return {
    props: {
      ...(await serverSideTranslations(locale || 'en', ['common', 'team'])),
    },
  };
}
