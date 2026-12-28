import { entryOf, readDraft, clearDraft, saveDraft, Entry } from '@/lib/studio';
import {
  begin,
  pending,
  purchase,
  startPlan,
  verifyPlan,
} from '@/lib/checkout';
import { GuideLinks } from '@/components/Studio/PhotoStart';
import { event } from '@/lib/ga';
import { useState, useEffect, useMemo } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { serverSideTranslations } from 'next-i18next/serverSideTranslations';
import { useTranslation } from 'next-i18next';
import { GetStaticPropsContext } from 'next';
import toast from 'react-hot-toast';

import {
  AIGenerationMode,
  AIGenerateResponse,
  AIGenerationResult,
} from '@/types/ai';
import type { AvatarOptions } from '@/lib/avatar-options';
import { hasChanges } from '@/lib/avatar-options';
import { useAIUsage } from '@/hooks/useAIUsage';
import { useAuth } from '@/contexts/AuthContext';

import dynamic from 'next/dynamic';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import AvatarControls from '@/components/AIGenerator/AvatarControls';
import ModeSelector from '@/components/AIGenerator/ModeSelector';
import ImageUploader from '@/components/AIGenerator/ImageUploader';
import TextInput from '@/components/AIGenerator/TextInput';
import GeneratingStatus from '@/components/AIGenerator/GeneratingStatus';
import GeneratedResult from '@/components/AIGenerator/GeneratedResult';
import DownloadUpgradePrompt from '@/components/AIGenerator/DownloadUpgradePrompt';
import DailyLimitBanner from '@/components/AIGenerator/DailyLimitBanner';
import ProductHuntBanner from '@/components/ProductHuntBanner';
import Image from 'next/legacy/image';

// 延迟加载非首屏组件
const AuthModal = dynamic(() => import('@/components/Auth/AuthModal'), {
  loading: () => null,
});
const UpgradeModal = dynamic(
  () => import('@/components/Pricing/UpgradeModal'),
  {
    loading: () => null,
  },
);
const PricingPlans = dynamic(
  () => import('@/components/Pricing/PricingPlans'),
  {
    loading: () => null,
  },
);
const ExamplesShowcase = dynamic(
  () => import('@/components/AIGenerator/ExamplesShowcase'),
  { loading: () => null },
);

// Keep a bounded history in this tab only. Do not persist photos or checkout offers.
const VERSION_LIMIT = 6;

interface AIGeneratorPageProps {
  locale?: string;
}

export default function AIGeneratorPage({
  locale: propLocale,
}: AIGeneratorPageProps) {
  const { t } = useTranslation('common');
  const router = useRouter();
  const { user, isLoading: isAuthLoading } = useAuth();
  const [entry, setEntry] = useState<Entry>('direct');
  const [mode, setMode] = useState<AIGenerationMode>('photo2avatar');
  const [inputImage, setInputImage] = useState<string>('');
  const [inputText, setInputText] = useState<string>('');
  const [options, setOptions] = useState<AvatarOptions>({});
  const [edits, setEdits] = useState<AvatarOptions>({});
  const [editing, setEditing] = useState(false);
  const [versions, setVersions] = useState<AIGenerationResult[]>([]);
  const [selected, setSelected] = useState(0);
  const generatedResult = versions[selected];
  const clearResults = () => {
    setEditing(false);
    setEdits({});
    setSelected(0);
    setVersions([]);
  };
  const [isGenerating, setIsGenerating] = useState(false);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);
  const [isDownloadPromptOpen, setIsDownloadPromptOpen] = useState(false);

  const { usageState, incrementUsage, checkUsage } = useAIUsage();

  useEffect(() => {
    if (!router.isReady || isAuthLoading) return undefined;
    const query = new URLSearchParams(window.location.search);
    if (query.has('unlock') || query.has('preview') || query.has('success'))
      return undefined;
    const source = entryOf(query.get('from'));
    const saved = readDraft();
    const draft =
      saved && (saved.source === source || (source === 'direct' && user?.id))
        ? saved
        : undefined;
    const style = draft?.style || query.get('style');
    if (style === 'bold' || style === 'fine' || style === 'classic')
      setOptions((prev) => ({ ...prev, style }));
    setEntry(draft?.source || source);
    if (draft) {
      setInputImage(draft.photo);
      setMode('photo2avatar');
      event({
        action: 'photo_preview_loaded',
        params: { entry: draft.source, language: router.locale },
      });
      if (user?.id) clearDraft();
      document.getElementById('ai-generator')?.scrollIntoView();
      const timer = setTimeout(
        clearDraft,
        Math.max(0, draft.expires - Date.now()),
      );
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [router.isReady, router.locale, isAuthLoading, user?.id]);

  // SPA navigation away discards unused drafts. OAuth leaves the document entirely.
  useEffect(() => {
    const discard = (url: string) => {
      if (!url.split(/[?#]/)[0].endsWith('/ai-generator')) clearDraft();
    };
    router.events.on('routeChangeStart', discard);
    return () => router.events.off('routeChangeStart', discard);
  }, [router.events]);

  const [buying, setBuying] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const readOrder = useMemo(
    () => async (payload: Record<string, unknown>) => {
      const response = await fetch('/api/stripe/avatar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, locale: router.locale }),
      });
      if (!response.ok) throw new Error('Order unavailable');
      return response.json();
    },
    [router.locale],
  );
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const order = query.get('unlock') || query.get('preview');
    if (!order || isAuthLoading) return undefined;
    if (!user?.id) {
      setIsAuthModalOpen(true);
      return undefined;
    }
    let active = true;
    setRecovering(true);
    readOrder({ order })
      .then((data) => {
        if (!active) return;
        const checkout = pending();
        if (checkout?.product === 'avatar' && checkout.reference === order)
          setEntry(entryOf(checkout.entry));
        setEditing(false);
        setSelected(0);
        setVersions([
          { version: 1, image: data.image, isPaid: data.paid, order },
        ]);
        if (data.paid) {
          if (query.has('unlock')) purchase('avatar', order, 199);
          event({
            action: 'avatar_unlock_verified',
            params: { source: 'return' },
          });
        } else if (query.has('unlock'))
          toast.error(t('ai.downloadUpgrade.pending'));
        document.getElementById('ai-generator')?.scrollIntoView();
      })
      .catch(() => {
        if (active) toast.error(t('ai.downloadUpgrade.retry'));
      })
      .finally(() => {
        if (active) setRecovering(false);
      });
    return () => {
      active = false;
    };
  }, [user?.id, isAuthLoading, t, readOrder]);

  const buyOriginal = async () => {
    if (!generatedResult || buying) return;
    setBuying(true);
    event({ action: 'avatar_unlock_click', params: { entry } });
    try {
      const data = await readOrder({
        offer: generatedResult.offer,
        order: generatedResult.order,
        checkout: true,
      });
      if (data.paid) {
        setVersions((current) =>
          current.map((item) =>
            item === generatedResult
              ? { version: item.version, image: data.image, isPaid: true }
              : item,
          ),
        );
        setIsDownloadPromptOpen(false);
      } else if (data.url) {
        begin('avatar', data.order, entry, 1.99);
        window.location.assign(data.url);
      } else throw new Error('Checkout unavailable');
    } catch {
      event({ action: 'checkout_error', params: { item_name: 'avatar' } });
      toast.error(t('pricing.upgradeModal.checkoutError'));
    } finally {
      setBuying(false);
    }
  };

  const buyCredits = async () => {
    if (buying) return;
    setBuying(true);
    event({ action: 'avatar_credits_click', params: { entry } });
    try {
      await startPlan('credits', router.locale || 'en', entry);
    } catch {
      event({
        action: 'checkout_error',
        params: { item_name: 'credits', entry },
      });
      toast.error(t('pricing.upgradeModal.checkoutError'));
      setBuying(false);
    }
  };

  useEffect(() => {
    if (
      isAuthLoading ||
      !user?.id ||
      new URLSearchParams(window.location.search).get('success') !== 'true'
    )
      return;
    verifyPlan()
      .then((ok) => {
        if (ok) {
          window.history.replaceState(
            window.history.state,
            '',
            window.location.pathname,
          );
          toast.success(t('studio:paid'));
          checkUsage();
        } else if (ok === false) toast.error(t('ai.downloadUpgrade.pending'));
      })
      .catch(() => toast.error(t('ai.downloadUpgrade.pending')));
  }, [checkUsage, isAuthLoading, user?.id, t]);

  const scrollToGenerator = () => {
    document
      .getElementById('ai-generator')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleGenerate = async () => {
    if (isGenerating) return;
    event({
      action: 'avatar_generate_click',
      params: { entry, mode, refinement: editing },
    });
    // Preserve the preview across a full-page OAuth return in this tab.
    if (!user) {
      if (mode === 'photo2avatar' && inputImage) {
        try {
          saveDraft(inputImage, entry, options.style);
        } catch {
          toast.error(t('studio:handoffError'));
        }
      }
      event({ action: 'avatar_login_required', params: { entry } });
      setIsAuthModalOpen(true);
      return;
    }

    // Check usage limits
    if (!usageState.isUnlimited && usageState.remaining <= 0) {
      setIsUpgradeModalOpen(true);
      return;
    }

    if (editing && (!generatedResult || !hasChanges(edits))) return;
    if (!editing && mode === 'photo2avatar' && !inputImage) {
      toast.error(t('ai.uploadTip'));
      return;
    }
    if (!editing && mode === 'text2avatar' && !inputText.trim()) {
      toast.error(t('ai.descPlaceholder'));
      return;
    }

    clearDraft();
    setIsGenerating(true);
    scrollToGenerator();

    try {
      const response = await fetch('/api/ai/generate-avatar', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify({
          mode,
          image: mode === 'photo2avatar' && inputImage ? inputImage : undefined,
          description:
            !editing && mode === 'text2avatar' ? inputText.trim() : undefined,
          options: editing ? edits : options,
          referenceImage: editing ? generatedResult.image : undefined,
        }),
      });

      const data: AIGenerateResponse = await response.json();

      if (response.status === 401) {
        if (mode === 'photo2avatar' && inputImage) {
          try {
            saveDraft(inputImage, entry, options.style);
          } catch {
            toast.error(t('studio:handoffError'));
          }
        }
        setIsAuthModalOpen(true);
        return;
      }

      if (response.status === 402) {
        setIsUpgradeModalOpen(true);
        return;
      }

      if (data.success && data.image) {
        const next = [
          ...versions,
          {
            version: (versions[versions.length - 1]?.version || 0) + 1,
            image: data.image,
            offer: data.offer,
            isPaid: data.isPaid === true,
          },
        ];
        // Keep the source version even if the user edited the oldest thumbnail.
        if (next.length > VERSION_LIMIT) next.splice(selected === 0 ? 1 : 0, 1);
        setVersions(next);
        setSelected(next.length - 1);
        setEditing(false);
        setEdits({});
        event({
          action: 'avatar_generated',
          params: { entry, mode, paid: !!data.isPaid, refinement: editing },
        });
        await incrementUsage();
      } else {
        throw new Error(data.error || 'Unknown error');
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Generation failed:', error);
      event({ action: 'avatar_generation_error', params: { entry, mode } });
      toast.error(t('ai.error'));
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDownload = () => {
    if (!generatedResult) return;

    if (
      !generatedResult.isPaid &&
      !generatedResult.offer &&
      !generatedResult.order &&
      !isDownloadPromptOpen
    ) {
      event({
        action: 'avatar_offer_view',
        params: { single: !!(generatedResult.offer || generatedResult.order) },
      });
      setIsDownloadPromptOpen(true);
      return;
    }

    const link = document.createElement('a');
    link.href = generatedResult.image;
    link.download = `notion-avatar-ai-${Date.now()}.png`;
    document.body.appendChild(link);
    event({
      action: 'avatar_download',
      params: {
        entry,
        paid: !!generatedResult?.isPaid,
        edge: 'original',
        transparent: false,
      },
    });
    link.click();
    document.body.removeChild(link);
    setIsDownloadPromptOpen(false);
  };

  const canGenerate = usageState.isUnlimited || usageState.remaining > 0;
  const isDisabled = !canGenerate && !!user;

  const handleApplyPrompt = (prompt: string) => {
    if (isGenerating || recovering) return;
    clearDraft();
    setMode('text2avatar');
    setInputText(prompt);
    setOptions({});
    clearResults();
    scrollToGenerator();
  };

  // Generate SEO URLs based on current locale
  // Use prop locale (from getStaticProps) for SSR, fallback to router.locale for CSR
  const currentLocale = propLocale || router.locale || 'en';
  const baseUrl = 'https://notion-avatar.app';
  const pagePath = '/ai-generator';
  const canonicalUrl =
    currentLocale === 'en'
      ? `${baseUrl}${pagePath}`
      : `${baseUrl}/${currentLocale}${pagePath}`;
  const pageTitle = `${t('ai.title')} | Notion Avatar Maker`;
  const pageDescription = t('ai.description');
  const pageKeywords = t('ai.seoKeywords') || t('siteKeywords');
  const ogImage = 'https://notion-avatar.app/social-ai.png';

  // Generate hreflang URLs
  const locales = [
    'en',
    'zh',
    'zh-TW',
    'ja',
    'ko',
    'es',
    'fr',
    'de',
    'ru',
    'pt',
  ];
  const generateHreflangUrl = (locale: string) =>
    locale === 'en'
      ? `${baseUrl}${pagePath}`
      : `${baseUrl}/${locale}${pagePath}`;

  const plans = useMemo(
    () => [
      {
        name: t('pricing.plans.free.name'),
        price: t('pricing.plans.free.price'),
        period: t('pricing.plans.free.period'),
        description: t('pricing.plans.free.description'),
        features: [
          t('pricing.plans.free.features.1'),
          t('pricing.plans.free.features.2'),
          t('pricing.plans.free.features.3'),
          t('pricing.plans.free.features.4'),
        ],
        buttonText: t('pricing.plans.free.buttonText'),
        buttonVariant: 'secondary' as const,
        priceType: null,
      },
      {
        name: t('pricing.plans.pro.name'),
        price: t('pricing.plans.pro.price'),
        period: t('pricing.plans.pro.period'),
        description: t('pricing.plans.pro.description'),
        features: [
          t('pricing.plans.pro.features.1'),
          t('pricing.plans.pro.features.2'),
          t('pricing.plans.pro.features.3'),
          t('pricing.plans.pro.features.4'),
          t('pricing.plans.pro.features.5'),
          t('pricing.plans.pro.features.6'),
        ],
        buttonText: t('pricing.plans.pro.buttonText'),
        buttonVariant: 'primary' as const,
        priceType: 'monthly',
        popular: true,
        yearlyPrice: t('pricing.plans.pro.yearlyPrice'),
        yearlyPeriod: t('pricing.plans.pro.yearlyPeriod'),
        yearlySave: t('pricing.plans.pro.yearlySave'),
        yearlyEquivalent: t('pricing.plans.pro.yearlyEquivalent'),
        yearlyPriceType: 'yearly',
      },
      {
        name: t('pricing.plans.credits.name'),
        price: t('pricing.plans.credits.price'),
        period: t('pricing.plans.credits.period'),
        description: t('pricing.plans.credits.description'),
        features: [
          t('pricing.plans.credits.features.1'),
          t('pricing.plans.credits.features.2'),
          t('pricing.plans.credits.features.3'),
          t('pricing.plans.credits.features.4'),
          t('pricing.plans.credits.features.5'),
        ],
        buttonText: t('pricing.plans.credits.buttonText'),
        buttonVariant: 'secondary' as const,
        priceType: 'credits',
      },
    ],
    [t],
  );

  const renderContent = () => {
    if (isGenerating || recovering) return <GeneratingStatus />;

    if (generatedResult && !editing) {
      return (
        <GeneratedResult
          entry={entry}
          busy={buying}
          onBuy={
            !generatedResult.isPaid &&
            (generatedResult.offer || generatedResult.order)
              ? buyOriginal
              : undefined
          }
          onCredits={!usageState.isUnlimited ? buyCredits : undefined}
          image={generatedResult.image}
          versions={versions}
          selected={selected}
          onSelect={setSelected}
          onRefine={() => {
            setEdits({});
            setEditing(true);
            scrollToGenerator();
          }}
          onDownload={handleDownload}
          onReset={clearResults}
          remaining={usageState.remaining}
          freeRemaining={usageState.freeRemaining}
          isUnlimited={usageState.isUnlimited}
          isPaidGeneration={generatedResult.isPaid}
          onUpgradeClick={() => setIsUpgradeModalOpen(true)}
        />
      );
    }

    const photo = mode === 'photo2avatar';
    const ready = editing
      ? hasChanges(edits)
      : photo
      ? !!inputImage
      : !!inputText.trim();
    const cost = usageState.freeRemaining
      ? 'ai.adjust.free'
      : 'ai.adjust.credit';
    return (
      <div className="w-full grid gap-3 md:grid-cols-2 md:gap-8">
        <div className="min-w-0 md:flex md:flex-col md:justify-center">
          {editing && generatedResult ? (
            <div className="flex flex-col items-center gap-1.5 md:gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={generatedResult.image}
                alt={t('ai.title')}
                className="w-full aspect-square object-contain max-w-[144px] md:max-w-xs rounded-2xl border-2 border-black"
              />
              <button
                type="button"
                className="text-sm underline"
                onClick={() => setEditing(false)}
              >
                {t('ai.adjust.back')}
              </button>
            </div>
          ) : photo ? (
            <ImageUploader
              preview={inputImage}
              onImageSelect={(selectedPhoto) => {
                clearDraft();
                setInputImage(selectedPhoto);
                event({
                  action: 'photo_selected',
                  params: {
                    entry,
                    language: router.locale || 'en',
                    surface: 'generator',
                  },
                });
              }}
              disabled={isDisabled}
            />
          ) : (
            <TextInput
              value={inputText}
              onChange={setInputText}
              disabled={isDisabled}
            />
          )}
        </div>
        <div className="min-w-0 flex flex-col items-center md:order-first md:border-r md:pr-8">
          <AvatarControls
            value={editing ? edits : options}
            onChange={editing ? setEdits : setOptions}
            editing={editing}
            showNote={editing || photo}
          />
          {user && canGenerate && !usageState.isUnlimited && (
            <p
              className="mt-3 text-xs text-gray-600 text-center"
              aria-live="polite"
            >
              {t(cost)}
            </p>
          )}
          <button
            onClick={handleGenerate}
            disabled={isAuthLoading || (!isDisabled && !ready)}
            type="button"
            className="mt-3 w-full py-3 px-4 rounded-full bg-black text-white font-bold text-lg hover:bg-gray-800 active:scale-95 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {isDisabled
              ? t('ai.upgrade')
              : editing
              ? t('ai.adjust.apply')
              : t('ai.generate')}
          </button>
          {isDisabled ? (
            <p className="mt-3 text-center text-sm text-gray-600">
              {t('ai.limitDesc')}
            </p>
          ) : user ? (
            <DailyLimitBanner
              remaining={usageState.remaining}
              total={usageState.total}
              isUnlimited={usageState.isUnlimited}
              freeRemaining={usageState.freeRemaining}
              paidCredits={usageState.paidCredits}
            />
          ) : (
            !isAuthLoading && (
              <button
                onClick={() => setIsAuthModalOpen(true)}
                type="button"
                className="mt-3 text-sm text-gray-600 underline hover:text-black"
              >
                {t('auth.signInDesc')}
              </button>
            )
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      <Head>
        <title>{pageTitle}</title>
        <meta name="description" content={pageDescription} />
        <meta name="keywords" content={pageKeywords} />
        <meta name="author" content="Notion Avatar" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <meta name="format-detection" content="telephone=no" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black" />
        <meta name="theme-color" content="#fffefc" />
        <meta name="msapplication-TileColor" content="#fffefc" />
        <meta
          name="msapplication-TileImage"
          content="/favicon/ms-icon-144x144.png"
        />
        <meta name="robots" content="index, follow" />
        <meta name="googlebot" content="index, follow" />
        <meta name="google" content="notranslate" />
        <meta charSet="utf-8" />

        {/* Open Graph / Facebook */}
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content={t('siteTitle')} />
        <meta property="og:title" content={pageTitle} />
        <meta property="og:description" content={pageDescription} />
        <meta property="og:url" content={canonicalUrl} />
        <meta property="og:image" content={ogImage} />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />

        {/* Twitter Card */}
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:site" content="@phillzou" />
        <meta name="twitter:title" content={pageTitle} />
        <meta name="twitter:description" content={pageDescription} />
        <meta name="twitter:image" content={ogImage} />

        {/* Canonical URL */}
        <link rel="canonical" href={canonicalUrl} />

        {/* Hreflang links */}
        {locales.map((locale) => (
          <link
            key={locale}
            rel="alternate"
            hrefLang={locale}
            href={generateHreflangUrl(locale)}
          />
        ))}
        <link
          rel="alternate"
          hrefLang="x-default"
          href={`${baseUrl}${pagePath}`}
        />

        {/* Favicon links */}
        <link
          rel="icon"
          type="image/png"
          sizes="32x32"
          href="/favicon/favicon-32x32.png"
        />
        <link
          rel="icon"
          type="image/png"
          sizes="96x96"
          href="/favicon/favicon-96x96.png"
        />
        <link
          rel="icon"
          type="image/png"
          sizes="16x16"
          href="/favicon/favicon-16x16.png"
        />
        <link rel="manifest" href="/manifest.json" />

        {/* Structured Data */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              '@context': 'https://schema.org',
              '@type': 'WebApplication',
              name: t('ai.title'),
              description: pageDescription,
              url: canonicalUrl,
              applicationCategory: 'DesignApplication',
              operatingSystem: 'Web',
              offers: {
                '@type': 'Offer',
                price: '0',
                priceCurrency: 'USD',
              },
              featureList: [
                'Photo to Avatar conversion',
                'Text to Avatar generation',
                'AI-powered avatar creation',
                'Notion-style avatar design',
              ],
            }),
          }}
        />
      </Head>

      <div className="min-h-screen flex flex-col bg-[#fffefc]">
        <ProductHuntBanner />
        <Header />

        <AuthModal
          isOpen={isAuthModalOpen}
          onClose={() => setIsAuthModalOpen(false)}
        />
        <UpgradeModal
          isOpen={isUpgradeModalOpen}
          onClose={() => setIsUpgradeModalOpen(false)}
          onLoginClick={() => {
            setIsUpgradeModalOpen(false);
            setIsAuthModalOpen(true);
          }}
        />
        <DownloadUpgradePrompt
          onBuy={
            generatedResult && (generatedResult.offer || generatedResult.order)
              ? buyOriginal
              : undefined
          }
          buying={buying}
          isOpen={isDownloadPromptOpen}
          onClose={() => setIsDownloadPromptOpen(false)}
          onUpgrade={() => {
            setIsDownloadPromptOpen(false);
            setIsUpgradeModalOpen(true);
          }}
          onDownloadAnyway={handleDownload}
        />

        <main className="flex-grow container mx-auto px-4 py-12">
          {/* Enhanced Hero Section */}
          <section className="text-center mb-16 animate-in fade-in slide-in-from-bottom-4 duration-500">
            <div className="relative inline-block mb-6">
              <h1 className="text-5xl md:text-6xl w-64 md:w-full font-bold text-gray-900 mb-4 relative">
                {t('ai.title')}
              </h1>
              <div className="absolute -right-8 -top-4 md:-top-8 md:-right-14 ">
                <Image
                  src="/icon/ai-stars.svg"
                  width={60}
                  height={60}
                  alt="Stars"
                  priority
                  loading="eager"
                  unoptimized
                />
              </div>
            </div>
            <p className="text-xl md:text-2xl text-gray-700 max-w-3xl mx-auto mb-8 leading-relaxed">
              {t('ai.heroSubtitle')}
            </p>
            <a
              href="https://www.producthunt.com/products/notion-avatar-maker-3?embed=true&utm_source=badge-featured&utm_medium=badge&utm_campaign=badge-notion-avatar-maker-2"
              target="_blank"
              rel="noopener noreferrer"
              className="flex justify-center"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                alt="Notion Avatar Maker - AI-powered online tool for making notion-style avatars. | Product Hunt"
                width="250"
                height="54"
                src="https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1057963&theme=dark&t=1767502844579"
                loading="lazy"
              />
            </a>
          </section>
          {/* Generator Section */}
          <section id="ai-generator" className="mb-16 scroll-mt-20">
            <div className="mx-auto bg-white rounded-3xl shadow-xl p-4 sm:p-7 border-4 border-black max-w-4xl">
              {!generatedResult && !isGenerating && !recovering && (
                <ModeSelector
                  currentMode={mode}
                  onModeChange={(nextMode) => {
                    if (nextMode !== mode) {
                      clearDraft();
                      setMode(nextMode);
                      setOptions({});
                    }
                  }}
                />
              )}
              <div className="flex flex-col items-center justify-center">
                {renderContent()}
              </div>
            </div>
          </section>

          {/* Steps Section */}

          <div className="mt-6 mx-auto flex justify-center">
            <Image
              src="/icon/arrow.svg"
              alt="Arrow"
              width={59}
              height={126}
              loading="lazy"
              unoptimized
            />
          </div>
          <section className="py-16 mb-12 animate-in fade-in slide-in-from-bottom-4 duration-500 delay-200">
            <div className="container mx-auto px-4 md:px-8">
              <h2 className="text-3xl font-bold text-center mb-12 text-gray-900">
                {t('ai.steps.title')}
              </h2>
              <div className="max-w-3xl mx-auto space-y-8">
                <div className="flex">
                  <div className="flex-shrink-0 w-10 h-10 rounded-full bg-black flex items-center justify-center text-white font-bold mr-4">
                    1
                  </div>
                  <div>
                    <h3 className="text-xl font-semibold text-gray-800 mb-2">
                      {t('ai.steps.step1Title')}
                    </h3>
                    <p className="text-gray-700 leading-relaxed">
                      {t('ai.steps.step1Desc')}
                    </p>
                  </div>
                </div>
                <div className="flex">
                  <div className="flex-shrink-0 w-10 h-10 rounded-full bg-black flex items-center justify-center text-white font-bold mr-4">
                    2
                  </div>
                  <div>
                    <h3 className="text-xl font-semibold text-gray-800 mb-2">
                      {t('ai.steps.step2Title')}
                    </h3>
                    <p className="text-gray-700 leading-relaxed">
                      {t('ai.steps.step2Desc')}
                    </p>
                  </div>
                </div>
                <div className="flex">
                  <div className="flex-shrink-0 w-10 h-10 rounded-full bg-black flex items-center justify-center text-white font-bold mr-4">
                    3
                  </div>
                  <div>
                    <h3 className="text-xl font-semibold text-gray-800 mb-2">
                      {t('ai.steps.step3Title')}
                    </h3>
                    <p className="text-gray-700 leading-relaxed">
                      {t('ai.steps.step3Desc')}
                    </p>
                  </div>
                </div>
                <div className="flex">
                  <div className="flex-shrink-0 w-10 h-10 rounded-full bg-black flex items-center justify-center text-white font-bold mr-4">
                    4
                  </div>
                  <div>
                    <h3 className="text-xl font-semibold text-gray-800 mb-2">
                      {t('ai.steps.step4Title')}
                    </h3>
                    <p className="text-gray-700 leading-relaxed">
                      {t('ai.steps.step4Desc')}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Examples Showcase Section */}
          <ExamplesShowcase onApplyPrompt={handleApplyPrompt} />

          <GuideLinks />
          {/* Pricing Section */}
          <section className="py-16 mb-12 animate-in fade-in slide-in-from-bottom-4 duration-500 delay-300">
            <div className="container mx-auto px-4 md:px-8">
              <PricingPlans
                plans={plans}
                title={t('ai.pricing.title')}
                description={t('ai.pricing.description')}
                onAuthRequired={() => setIsAuthModalOpen(true)}
              />
            </div>
          </section>

          {/* FAQ Section */}
          <section className="py-16 mb-12 animate-in fade-in slide-in-from-bottom-4 duration-500 delay-400">
            <div className="container mx-auto px-4 md:px-8">
              <h2 className="text-3xl font-bold text-center mb-12 text-gray-900">
                {t('ai.faq.title')}
              </h2>
              <div className="max-w-3xl mx-auto space-y-6">
                <div className="bg-white rounded-xl p-6 border-3 border-black">
                  <h3 className="text-xl font-semibold text-gray-800 mb-3">
                    {t('ai.faq.q1')}
                  </h3>
                  <p className="text-gray-700 leading-relaxed">
                    {t('ai.faq.a1')}
                  </p>
                </div>
                <div className="bg-white rounded-xl p-6 border-3 border-black">
                  <h3 className="text-xl font-semibold text-gray-800 mb-3">
                    {t('ai.faq.q2')}
                  </h3>
                  <p className="text-gray-700 leading-relaxed">
                    {t('ai.faq.a2')}
                  </p>
                </div>
                <div className="bg-white rounded-xl p-6 border-3 border-black">
                  <h3 className="text-xl font-semibold text-gray-800 mb-3">
                    {t('ai.faq.q3')}
                  </h3>
                  <p className="text-gray-700 leading-relaxed">
                    {t('ai.faq.a3')}
                  </p>
                </div>
                <div className="bg-white rounded-xl p-6 border-3 border-black">
                  <h3 className="text-xl font-semibold text-gray-800 mb-3">
                    {t('ai.faq.q4')}
                  </h3>
                  <p className="text-gray-700 leading-relaxed">
                    {t('ai.faq.a4')}
                  </p>
                </div>
              </div>
            </div>
          </section>
        </main>

        <Footer />
      </div>
    </>
  );
}

export async function getStaticProps({
  locale,
}: GetStaticPropsContext & { locale: string }) {
  return {
    props: {
      locale,
      ...(await serverSideTranslations(locale, ['common', 'team', 'studio'])),
    },
  };
}
