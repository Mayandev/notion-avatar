import type { AIGenerationMode } from '@/types/ai';

export const legacy = 'gemini-2.5-flash-image';
export const lite = 'gemini-3.1-flash-lite-image';
export const flash = 'gemini-3.1-flash-image';

export type AvatarModel = typeof legacy | typeof lite | typeof flash;
export interface AvatarSource {
  mode: AIGenerationMode;
  model: AvatarModel;
  fallback: boolean;
  variant?: 'A' | 'B';
}
export interface GenerationInfo extends AvatarSource {
  elapsedMs: number;
}

// Checkout state comes back from tab storage. Only copy known dimensions,
// never the prompt, image, offer or other untrusted fields into analytics.
export function avatarSource(info?: AvatarSource): AvatarSource | undefined {
  if (!info) return undefined;
  const { mode, model, fallback } = info;
  if (
    (mode !== 'photo2avatar' && mode !== 'text2avatar') ||
    ![legacy, lite, flash].includes(model) ||
    typeof fallback !== 'boolean'
  )
    return undefined;
  const { variant } = info;
  return variant === 'A' || variant === 'B'
    ? { mode, model, fallback, variant }
    : { mode, model, fallback };
}

export function avatarTags(info?: AvatarSource) {
  const source = avatarSource(info);
  return source
    ? {
        mode: source.mode,
        avatar_model: source.model,
        ...(source.variant ? { avatar_variant: source.variant } : {}),
        model_fallback: source.fallback ? 'yes' : 'no',
      }
    : {};
}
