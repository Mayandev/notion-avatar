import type { AvatarOptions } from '@/lib/avatar-options';

export type AIGenerationMode = 'photo2avatar' | 'text2avatar';

export interface AIGenerateRequest {
  mode: AIGenerationMode;
  image?: string; // Base64 for photo2avatar
  description?: string; // Text prompt for text2avatar
  options?: AvatarOptions;
  referenceImage?: string; // Current avatar to edit, separate from the source photo
}

export interface AIGenerateResponse {
  offer?: string;
  success: boolean;
  image?: string; // Base64 image
  isPaid?: boolean; // Whether this image used a credit or Pro entitlement
  error?: string;
}

export interface AIGenerationResult {
  version: number;
  offer?: string;
  order?: string;
  image: string;
  isPaid: boolean;
}

export interface AIUsageState {
  remaining: number;
  total: number;
  isUnlimited: boolean;
}
