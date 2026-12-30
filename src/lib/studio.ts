export const guides = {
  photo: 'photo-to-notion-avatar',
  faces: 'notion-faces-alternative',
  style: 'notion-style-avatar',
  profile: 'notion-profile-picture-maker',
} as const;
export type Guide = keyof typeof guides;
export type Entry = Guide | 'home' | 'direct';
export function entryOf(value: unknown): Entry {
  return value === 'home' ||
    value === 'photo' ||
    value === 'faces' ||
    value === 'style' ||
    value === 'profile'
    ? value
    : 'direct';
}
export const homePhotoKey = 'notion-avatar:photo-draft';
const lifetime = 20 * 60 * 1000;
type Draft = {
  source: Entry;
  expires: number;
} & (
  | { mode: 'photo2avatar'; photo: string }
  | { mode: 'text2avatar'; description: string }
);

// One pending input per tab, never included in a URL, cookie or analytics event.
export function saveDraft(photo: string, source: Entry) {
  sessionStorage.setItem(
    homePhotoKey,
    JSON.stringify({ photo, source, expires: Date.now() + lifetime }),
  );
}
export function saveTextDraft(description: string, source: Entry) {
  sessionStorage.setItem(
    homePhotoKey,
    JSON.stringify({ description, source, expires: Date.now() + lifetime }),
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
    const now = Date.now();
    if (
      Number.isSafeInteger(draft?.expires) &&
      draft.expires > now &&
      draft.expires <= now + lifetime
    ) {
      const { photo, description, expires } = draft;
      const source = entryOf(draft.source);
      if (
        description === undefined &&
        typeof photo === 'string' &&
        photo.startsWith('data:image/jpeg;base64,')
      )
        return { mode: 'photo2avatar', photo, expires, source };
      if (
        photo === undefined &&
        typeof description === 'string' &&
        description.trim() &&
        description.length <= 1000
      )
        return { mode: 'text2avatar', description, expires, source };
    }
  } catch {
    /* Storage may be disabled in private browsing. */
  }
  clearDraft();
  return undefined;
}
