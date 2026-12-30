import { useState } from 'react';
import Image from 'next/legacy/image';

interface ImageComparisonProps {
  before: string;
  after: string;
  beforeLabel: string;
  afterLabel: string;
  hover?: boolean;
}

export default function ImageComparison({
  before,
  after,
  beforeLabel,
  afterLabel,
  hover = true,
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
          (hover && e.pointerType === 'mouse') ||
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
