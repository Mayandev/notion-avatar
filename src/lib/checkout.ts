import { avatarSource, avatarTags, AvatarSource } from './avatar-models';
import { event } from './ga';
import { entryOf } from './studio';

const key = 'avatar:checkout';
type Product = 'avatar' | 'credits' | 'monthly' | 'yearly' | 'team';
type Pending = {
  product: Product;
  reference: string;
  transaction: string;
  avatarCents?: number;
  source?: AvatarSource;
  entry: string;
};

// The reference stays in this tab. Analytics gets a separate deduplication ID.
export function begin(
  product: Product,
  reference: string,
  entry: string,
  value?: number,
  source?: AvatarSource,
) {
  try {
    sessionStorage.setItem(
      key,
      JSON.stringify({
        product,
        reference,
        entry,
        transaction: crypto.randomUUID(),
        avatarCents:
          product === 'avatar' && value !== undefined
            ? Math.round(value * 100)
            : undefined,
        source: avatarSource(source),
      }),
    );
  } catch {
    /* A disabled storage API must not prevent checkout. */
  }
  event({
    action: 'begin_checkout',
    params: {
      ...avatarTags(source),
      item_name: product,
      entry,
      currency: 'USD',
      value,
      items: [{ item_id: product, quantity: 1 }],
    },
  });
}
export function pending(): Pending | undefined {
  try {
    return JSON.parse(sessionStorage.getItem(key) || 'null') || undefined;
  } catch {
    return undefined;
  }
}
export function purchase(
  product: Product,
  reference: string,
  cents: number,
  currency = 'usd',
) {
  const row = pending();
  if (
    !row ||
    row.product !== product ||
    row.reference !== reference ||
    !row.transaction
  )
    return;
  try {
    sessionStorage.removeItem(key);
  } catch {
    return;
  }
  const value = cents / 100;
  event({
    action: 'purchase',
    params: {
      ...avatarTags(row.source),
      transaction_id: row.transaction,
      currency: currency.toUpperCase(),
      value,
      entry: row.entry,
      items: [{ item_id: product, price: value, quantity: 1 }],
    },
  });
}
export async function startPlan(
  priceType: string,
  locale: string,
  entry: string,
  source?: AvatarSource,
) {
  if (priceType !== 'credits' && priceType !== 'monthly')
    throw new Error('Invalid product');
  const response = await fetch('/api/stripe/create-checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ priceType, locale }),
  });
  if (!response.ok) throw new Error('Checkout unavailable');
  const data = await response.json();
  if (!data.url || !data.sessionId) throw new Error('Missing checkout session');
  begin(
    priceType,
    data.sessionId,
    entry,
    data.currency === 'usd' && Number.isInteger(data.amount)
      ? data.amount / 100
      : undefined,
    source,
  );
  window.location.assign(data.url);
}

export async function verifyPlan() {
  const row = pending();
  if (!row || !['monthly', 'yearly', 'credits'].includes(row.product))
    return undefined;
  const response = await fetch('/api/stripe/receipt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId: row.reference }),
  });
  if (!response.ok) return false;
  const data = await response.json();
  if (data.product !== row.product || !data.paid) return false;
  purchase(data.product, row.reference, data.amount, data.currency);
  return true;
}

export function planEntry(fallback: string) {
  if (typeof window === 'undefined') return fallback;
  const source = entryOf(
    new URLSearchParams(window.location.search).get('from'),
  );
  return source === 'direct' ? fallback : source;
}
