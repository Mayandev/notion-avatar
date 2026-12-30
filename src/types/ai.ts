import type { AvatarSource, GenerationInfo } from '@/lib/avatar-models';

export type AIGenerationMode = 'photo2avatar' | 'text2avatar';

export interface AIGenerateRequest {
  mode: AIGenerationMode;
  image?: string; // Base64 for photo2avatar
  description?: string; // Text prompt for text2avatar
}

export interface AvatarPreview {
  image: string;
  generation?: GenerationInfo;
  offer?: string;
}

export interface AIGenerateResponse {
  alternative?: AvatarPreview;
  generation?: GenerationInfo;
  offer?: string;
  success: boolean;
  image?: string; // Base64 image
  isPaid?: boolean; // Whether this image used a credit or Pro entitlement
  error?: string;
}

export interface AIGenerationResult {
  source?: AvatarSource;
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
