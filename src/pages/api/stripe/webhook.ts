/* eslint-disable no-console */
import { settleUnlock } from '@/lib/unlock';
import type { NextApiRequest, NextApiResponse } from 'next';
import Stripe from 'stripe';
import { createServiceClient } from '@/lib/supabase/server';

const stripeSecretKey = process.env.STRIPE_SECRET_KEY || '';
const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET || '';

const stripe = new Stripe(stripeSecretKey, {
  apiVersion: '2025-05-28.basil' as Stripe.LatestApiVersion,
});

export const config = {
  api: {
    bodyParser: false,
  },
};

async function getRawBody(req: NextApiRequest): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    req.on('data', (chunk: Uint8Array) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

type Store = ReturnType<typeof createServiceClient>;

function objectId(value: string | { id: string } | null | undefined) {
  return typeof value === 'string' ? value : value?.id;
}

// Read the current state on retries, including delayed payment failures and
// cancellations. Never apply an old event snapshot over a successful renewal.
async function syncSubscription(db: Store, id: string, checkoutUser?: string) {
  const subscription = await stripe.subscriptions.retrieve(id);
  const item = subscription.items.data[0];
  const legacy = subscription as Stripe.Subscription & {
    current_period_start?: number;
    current_period_end?: number;
  };
  const start = item?.current_period_start ?? legacy.current_period_start;
  const end = item?.current_period_end ?? legacy.current_period_end;
  const interval = item?.price.recurring?.interval;
  const active = subscription.status === 'active';
  if (
    active &&
    (!start || !end || !['year', 'month'].includes(interval || ''))
  ) {
    throw new Error('Incomplete billing period');
  }
  const row = {
    status: active ? 'active' : subscription.status,
    plan_type: active ? (interval === 'year' ? 'yearly' : 'monthly') : 'free',
    current_period_start: start ? new Date(start * 1000).toISOString() : null,
    current_period_end: end ? new Date(end * 1000).toISOString() : null,
    cancel_at_period_end: subscription.cancel_at_period_end,
  };
  const owner = subscription.metadata?.user_id;
  if (owner && checkoutUser && checkoutUser !== owner) {
    throw new Error('Subscription owner mismatch');
  }
  const userId = checkoutUser || owner;
  // Only attach an active purchase. A canceled subscription may have already
  // been replaced by another subscription on the same account.
  if (active && userId) {
    const { error } = await db
      .from('subscriptions')
      .upsert(
        { ...row, user_id: userId, stripe_subscription_id: id },
        { onConflict: 'user_id' },
      );
    if (error) throw error;
    return;
  }
  const { data, error } = await db
    .from('subscriptions')
    .update(row)
    .eq('stripe_subscription_id', id)
    .select('id');
  if (error) throw error;
  if (active && !data?.length) throw new Error('Missing subscription mapping');
}

async function fulfill(db: Store, session: Stripe.Checkout.Session) {
  const userId = session.metadata?.user_id;
  const type = session.metadata?.price_type;
  if (!userId || !type) throw new Error('Missing checkout metadata');
  if (session.payment_status !== 'paid') return;
  if (type === 'avatar') {
    await settleUnlock(db, session);
    return;
  }
  if (type === 'monthly' || type === 'yearly') {
    const id = objectId(session.subscription);
    if (!id) throw new Error('Missing subscription');
    await syncSubscription(db, id, userId);
    return;
  }
  const intent = objectId(session.payment_intent);
  if (!intent) throw new Error('Missing payment intent');
  const purchase = { user_id: userId, stripe_payment_intent_id: intent };
  // DO NOTHING on duplicates: updating would refill previously spent credits.
  const options = {
    onConflict: 'stripe_payment_intent_id',
    ignoreDuplicates: true,
  };
  if (type === 'credits') {
    const { error } = await db
      .from('credit_packages')
      .upsert(
        { ...purchase, credits_purchased: 10, credits_remaining: 10 },
        options,
      );
    if (error) throw error;
  } else if (type === 'resource-pack' && session.metadata?.resource_pack_id) {
    const { error } = await db
      .from('resource_purchases')
      .upsert(
        { ...purchase, resource_pack_id: session.metadata.resource_pack_id },
        options,
      );
    if (error) throw error;
  } else {
    throw new Error('Unknown checkout item');
  }
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!webhookSecret)
    return res.status(503).json({ error: 'Webhook unavailable' });
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(
      await getRawBody(req),
      req.headers['stripe-signature'] || '',
      webhookSecret,
    );
  } catch {
    return res
      .status(400)
      .json({ error: 'Webhook signature verification failed' });
  }

  try {
    const db = createServiceClient();
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded':
        await fulfill(db, event.data.object);
        break;
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
        await syncSubscription(db, event.data.object.id);
        break;
      case 'invoice.paid':
      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice & {
          subscription?: string;
        };
        const id = objectId(
          invoice.parent?.subscription_details?.subscription ??
            invoice.subscription,
        );
        if (id) await syncSubscription(db, id);
        break;
      }
      default:
        break;
    }
    return res.status(200).json({ received: true });
  } catch (error) {
    console.error(
      'Stripe fulfillment failed',
      event.id,
      event.type,
      error instanceof Error ? error.name : 'database error',
    );
    return res.status(500).json({ error: 'Webhook handler failed' });
  }
}
