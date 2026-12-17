import { useState } from 'react';
import { useTranslation } from 'next-i18next';
import Image from 'next/legacy/image';

import hood from './gallery/hood.webp';
import profile from './gallery/profile.webp';
import curls from './gallery/curls.webp';
import star from './gallery/star.webp';
import headphones from './gallery/headphones.webp';
import hoops from './gallery/hoops.webp';

interface ExamplesShowcaseProps {
  onApplyPrompt?: (prompt: string) => void;
}

interface ImageComparisonProps {
  before: string;
  framing?: string;
  after: string;
  beforeLabel: string;
  afterLabel: string;
}

function ImageComparison({
  before,
  framing,
  after,
  beforeLabel,
  afterLabel,
}: ImageComparisonProps) {
  const [sliderPosition, setSliderPosition] = useState(50);
  const moveSlider = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const percent = ((event.clientX - rect.left) / rect.width) * 100;
    setSliderPosition(Math.max(0, Math.min(100, percent)));
  };

  return (
    <div
      className="relative w-full aspect-square bg-white rounded-lg overflow-hidden border-3 border-black cursor-col-resize select-none"
      style={{ touchAction: 'pan-y' }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        moveSlider(e);
      }}
      onPointerMove={(e) => {
        if (
          e.pointerType === 'mouse' ||
          e.currentTarget.hasPointerCapture(e.pointerId)
        )
          moveSlider(e);
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          setSliderPosition(
            Math.min(
              100,
              Math.max(0, sliderPosition + (e.key === 'ArrowLeft' ? -5 : 5)),
            ),
          );
        } else if (e.key === 'Home' || e.key === 'End') {
          e.preventDefault();
          setSliderPosition(e.key === 'Home' ? 0 : 100);
        }
      }}
      role="slider"
      aria-label={`${beforeLabel} / ${afterLabel}`}
      aria-valuenow={sliderPosition}
      aria-valuemin={0}
      aria-valuemax={100}
      tabIndex={0}
    >
      {/* Generated portrait */}
      <div className="absolute inset-0">
        <Image
          src={after}
          draggable={false}
          alt={afterLabel}
          layout="fill"
          objectFit="cover"
          unoptimized
        />
      </div>

      {/* Source photo */}
      <div
        className="absolute inset-0 overflow-hidden"
        style={{ clipPath: `inset(0 ${100 - sliderPosition}% 0 0)` }}
      >
        <Image
          src={before}
          style={{ transform: framing }}
          draggable={false}
          alt={beforeLabel}
          layout="fill"
          objectFit="cover"
          unoptimized
        />
      </div>

      {/* Slider Line */}
      <div
        className="absolute top-0 bottom-0 w-1 bg-black z-20 transition-opacity group-hover:opacity-100 opacity-80"
        style={{ left: `${sliderPosition}%`, transform: 'translateX(-50%)' }}
      >
        {/* Slider Handle */}
        <div className="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 w-12 h-12 bg-black rounded-full border-4 border-white flex items-center justify-center shadow-lg cursor-grab active:cursor-grabbing">
          <div className="flex gap-1">
            <div className="w-1 h-4 bg-white rounded-full" />
            <div className="w-1 h-4 bg-white rounded-full" />
            <div className="w-1 h-4 bg-white rounded-full" />
          </div>
        </div>
      </div>

      {/* Labels */}
      <div className="absolute top-2 left-2 bg-black text-white text-xs font-bold px-3 py-1 rounded-full z-10 border-2 border-white">
        {beforeLabel}
      </div>
      <div className="absolute top-2 right-2 bg-black text-white text-xs font-bold px-3 py-1 rounded-full z-10 border-2 border-white">
        {afterLabel}
      </div>
    </div>
  );
}

export default function ExamplesShowcase({
  onApplyPrompt,
}: ExamplesShowcaseProps) {
  const { t } = useTranslation('common');

  const photoExamples = [hood, profile, curls].map((image, i) => ({
    before: `https://uclqvnpqvartezdtmgpn.supabase.co/storage/v1/object/public/static-resource/ai-image-demo${
      i + 1
    }-original.png`,
    // Align the distant subject’s eyes with the close-up avatar.
    framing: image === hood ? 'translate(-1%, -33%) scale(1.85)' : undefined,
    after: image.src,
  }));
  const textExamples = [
    { after: star.src, prompt: t('ai.examples.prompt1') },
    { after: headphones.src, prompt: t('ai.examples.prompt2') },
    { after: hoops.src, prompt: t('ai.examples.prompt3') },
  ];

  return (
    <section className="py-16 relative animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="max-w-6xl mx-auto px-4">
        {/* Photo to Avatar Examples */}
        <div className="mb-20">
          <div className="text-center mb-12">
            <h2 className="text-3xl font-bold text-gray-900 mb-4 inline-block relative">
              <span className="relative">{t('ai.examples.photoTitle')}</span>
              <span className="absolute top-[-32px] left-[-32px]">
                <Image
                  src="/icon/bling.svg"
                  width={32}
                  height={34}
                  alt="Bling"
                  unoptimized
                />
              </span>
            </h2>
            <p className="mt-4 text-gray-600 max-w-2xl mx-auto">
              {t('ai.examples.photoDesc')}
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-8">
            {photoExamples.map((example) => (
              <div
                key={`photo-${example.before}-${example.after}`}
                className="bg-white border-3 border-black rounded-lg p-6 transition-transform duration-200 shadow-sm"
              >
                <ImageComparison
                  before={example.before}
                  framing={example.framing}
                  after={example.after}
                  beforeLabel={t('ai.examples.before')}
                  afterLabel={t('ai.examples.after')}
                />
              </div>
            ))}
          </div>
        </div>

        {/* Text to Avatar Examples */}
        <div>
          <div className="text-center mb-12 relative">
            <h2 className="text-3xl font-bold text-gray-900 mb-4 inline-block relative">
              <span className="relative">{t('ai.examples.textTitle')}</span>
            </h2>
            <p className="mt-4 text-gray-600 max-w-2xl mx-auto">
              {t('ai.examples.textDesc')}
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-8">
            {textExamples.map((example) => (
              <div
                key={`text-${example.after}-${example.prompt || ''}`}
                className="bg-white border-3 border-black rounded-xl p-6 transition-transform duration-200 flex flex-col shadow-sm"
              >
                {/* Prompt */}
                {example.prompt && (
                  <div className="mb-4">
                    <div className="bg-gray-50 border-3 border-gray-300 rounded-lg p-4">
                      <div className="flex items-start gap-3">
                        <div className="flex-shrink-0 mt-0.5">
                          <svg
                            className="w-5 h-5 text-black"
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeWidth={2}
                              d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z"
                            />
                          </svg>
                        </div>
                        <p className="text-sm text-gray-800 leading-relaxed flex-1 font-medium">
                          &ldquo;{example.prompt}&rdquo;
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Generated Avatar */}
                <div className="relative mt-auto mb-4">
                  <div className="relative w-full aspect-square bg-white rounded-lg overflow-hidden border-3 border-black">
                    <Image
                      src={example.after}
                      alt={example.prompt}
                      layout="fill"
                      objectFit="cover"
                      unoptimized
                    />
                  </div>
                </div>

                {/* Apply Button */}
                {example.prompt && onApplyPrompt && (
                  <button
                    onClick={() => {
                      if (example.prompt) {
                        onApplyPrompt(example.prompt);
                      }
                    }}
                    type="button"
                    className="w-full py-3 px-4 rounded-full bg-black text-white font-bold text-sm transition-all border-3 border-black shadow-sm hover:shadow-md"
                  >
                    {t('ai.examples.apply')}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
