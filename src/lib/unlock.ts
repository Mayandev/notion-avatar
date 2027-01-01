import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHmac,
} from 'crypto';

import type Stripe from 'stripe';
import type { createServiceClient } from './supabase/server';

export const AVATAR_PRICE_CENTS = 99;
// Older Stripe sessions have no price tag and may still send delayed webhooks.
const LEGACY_AVATAR_CENTS = 199;

// Short-lived offer. Only the encrypted result leaves the server before checkout.
function key() {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error('Missing key');
  return createHmac('sha256', secret).update('notion-avatar:offer:v1').digest();
}
export function sealOffer(
  owner: string,
  id: string,
  image: string,
  secondOf?: string,
) {
  if (
    image.length > 1700000 ||
    !/^data:image\/(png|jpeg|webp);base64,/.test(image)
  )
    return undefined;
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), nonce);
  cipher.setAAD(Buffer.from(owner));
  const data = JSON.stringify({
    id,
    image,
    secondOf,
    expires: Date.now() + 3600000,
  });
  return Buffer.concat([
    nonce,
    cipher.update(data),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString('base64');
}
export function openOffer(owner: string, token: string) {
  const raw = Buffer.from(token, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
  cipher.setAAD(Buffer.from(owner));
  cipher.setAuthTag(raw.subarray(-16));
  const data = JSON.parse(
    Buffer.concat([
      cipher.update(raw.subarray(12, -16)),
      cipher.final(),
    ]).toString(),
  );
  if (data.expires <= Date.now()) throw new Error('Expired');
  return data as { id: string; image: string; secondOf?: string };
}

export async function settleUnlock(
  db: ReturnType<typeof createServiceClient>,
  session: Stripe.Checkout.Session,
) {
  const id = session.metadata?.avatar_id;
  const owner = session.metadata?.user_id;
  if (
    !id ||
    !owner ||
    session.metadata?.price_type !== 'avatar' ||
    session.mode !== 'payment' ||
    session.payment_status !== 'paid' ||
    (session.metadata.price_cents === undefined
      ? session.amount_total !== LEGACY_AVATAR_CENTS
      : session.metadata.price_cents !== String(AVATAR_PRICE_CENTS) ||
        session.amount_total !== AVATAR_PRICE_CENTS) ||
    session.currency !== 'usd' ||
    !session.payment_intent
  )
    throw new Error('Invalid payment');
  const { error, data } = await db
    .from('avatar_unlocks')
    .update({ paid_at: new Date(session.created * 1000).toISOString() })
    .eq('id', id)
    .eq('user_id', owner)
    .eq('session_id', session.id)
    .select('id')
    .single();
  if (error || !data) throw new Error('Order mismatch');
}
