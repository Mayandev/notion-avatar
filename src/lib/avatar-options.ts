export const choices = {
  style: ['classic', 'fine', 'bold'],
  expression: ['smile', 'laugh'],
  framing: ['close', 'shoulders', 'half'],
} as const;

export type OptionGroup = keyof typeof choices;
export type AvatarOptions = {
  [K in OptionGroup]?: typeof choices[K][number];
} & { note?: string };

export const NOTE_LIMIT = 160;

export function hasChanges(options: AvatarOptions) {
  return !!(
    options.style ||
    options.expression ||
    options.framing ||
    options.note?.trim()
  );
}

export function validOptions(value: unknown): value is AvatarOptions {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value).every(([key, item]) => {
    if (typeof item !== 'string') return false;
    if (key === 'note') return item.length <= NOTE_LIMIT;
    if (!Object.prototype.hasOwnProperty.call(choices, key)) return false;
    const allowed: readonly string[] = choices[key as OptionGroup];
    return allowed.includes(item);
  });
}
