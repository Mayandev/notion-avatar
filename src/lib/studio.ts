import type { AvatarOptions } from './avatar-options';

export const guides = {
  photo: 'photo-to-notion-avatar',
  faces: 'notion-faces-alternative',
  style: 'notion-style-avatar',
} as const;
export type Guide = keyof typeof guides;
export type Entry = Guide | 'home' | 'direct';
export function entryOf(value: unknown): Entry {
  return value === 'home' ||
    value === 'photo' ||
    value === 'faces' ||
    value === 'style'
    ? value
    : 'direct';
}
export const homePhotoKey = 'notion-avatar:photo-draft';
const lifetime = 20 * 60 * 1000;
type Draft = {
  photo: string;
  source: Entry;
  style?: AvatarOptions['style'];
  expires: number;
};

// One pending photo per tab, never included in a URL, cookie or analytics event.
export function saveDraft(
  photo: string,
  source: Entry,
  style?: AvatarOptions['style'],
) {
  sessionStorage.setItem(
    homePhotoKey,
    JSON.stringify({ photo, source, style, expires: Date.now() + lifetime }),
  );
}
export function clearDraft() {
  try {
    sessionStorage.removeItem(homePhotoKey);
  } catch {
    /* no storage */
  }
}
export function readDraft(): Draft | undefined {
  try {
    const raw = sessionStorage.getItem(homePhotoKey);
    if (!raw) return undefined;
    const draft = JSON.parse(raw);
    if (
      draft?.expires > Date.now() &&
      typeof draft.photo === 'string' &&
      draft.photo.startsWith('data:image/jpeg;base64,')
    )
      return { ...draft, source: entryOf(draft.source) };
  } catch {
    /* Storage may be disabled in private browsing. */
  }
  clearDraft();
  return undefined;
}
