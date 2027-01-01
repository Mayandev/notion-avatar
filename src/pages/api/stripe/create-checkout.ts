import type { NextApiRequest, NextApiResponse } from 'next';
import Stripe from 'stripe';
import { createClient } from '@/lib/supabase/server';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: '2025-05-28.basil' as Stripe.LatestApiVersion,
});

const MONTHLY_CENTS = 799;

async function monthlyItem(
  priceId: string,
): Promise<Stripe.Checkout.SessionCreateParams.LineItem> {
  const price = await stripe.prices.retrieve(priceId);
  if (
    !price.active ||
    price.currency !== 'usd' ||
    price.recurring?.interval !== 'month' ||
    price.recurring.interval_count !== 1 ||
    price.recurring.usage_type !== 'licensed' ||
    price.billing_scheme !== 'per_unit' ||
    price.transform_quantity ||
    typeof price.product !== 'string'
  )
    throw new Error('Invalid Pro monthly price');

  if (price.unit_amount === MONTHLY_CENTS)
    return { price: priceId, quantity: 1 };

  // Reuse the existing Pro product without altering any active subscriptions.
  if (price.unit_amount !== 999)
    throw new Error('Unexpected Pro monthly price');
  return {
    quantity: 1,
    price_data: {
      product: price.product,
      currency: 'usd',
      unit_amount: MONTHLY_CENTS,
      recurring: { interval: 'month' },
      tax_behavior: price.tax_behavior ?? undefined,
    },
  };
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  res.setHeader('Cache-Control', 'private, no-store');
  if (
    process.env.VERCEL_ENV === 'preview' &&
    !process.env.STRIPE_SECRET_KEY?.startsWith('sk_test_')
  )
    return res.status(403).end();
  try {
    const supabase = createClient(req, res);
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { priceType } = req.body || {};

    if (priceType !== 'monthly' && priceType !== 'credits') {
      return res.status(400).json({ error: 'Invalid price type' });
    }

    const monthly = priceType === 'monthly';
    const priceId = monthly
      ? process.env.STRIPE_MONTHLY_PRICE_ID
      : process.env.STRIPE_CREDITS_PRICE_ID;
    if (!priceId)
      return res.status(500).json({ error: 'Price not configured' });
    const item = monthly
      ? await monthlyItem(priceId)
      : { price: priceId, quantity: 1 };

    // Get or create Stripe customer
    const { data: profile } = await supabase
      .from('profiles')
      .select('stripe_customer_id')
      .eq('id', user.id)
      .single();

    let customerId = profile?.stripe_customer_id;
    let needsCreate = !customerId;

    // Verify customer exists if we have an ID
    if (customerId) {
      try {
        await stripe.customers.retrieve(customerId);
      } catch (error: any) {
        // Customer doesn't exist or is invalid, create a new one
        if (error.code === 'resource_missing') {
          console.log('Customer not found, creating new one:', customerId);
          needsCreate = true;
          customerId = null;
        } else {
          throw error;
        }
      }
    }

    if (needsCreate) {
      const customer = await stripe.customers.create({
        email: user.email,
        metadata: {
          supabase_user_id: user.id,
        },
      });
      customerId = customer.id;

      // Save customer ID to profile
      await supabase
        .from('profiles')
        .update({ stripe_customer_id: customerId })
        .eq('id', user.id);
    }

    const { locale } = req.body;
    const prefix =
      typeof locale === 'string' &&
      ['zh', 'zh-TW', 'ja', 'ko', 'es', 'fr', 'de', 'ru', 'pt'].includes(locale)
        ? `/${locale}`
        : '';
    const { origin } = new URL(
      process.env.NEXT_PUBLIC_URL || 'https://notion-avatar.app',
    );
    // Create checkout session
    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      mode: monthly ? 'subscription' : 'payment',
      subscription_data: monthly
        ? { metadata: { user_id: user.id } }
        : undefined,
      payment_method_types: ['card'],
      line_items: [item],
      success_url: `${origin}${prefix}/ai-generator?success=true`,
      cancel_url: `${origin}${prefix}/pricing?canceled=true`,
      metadata: {
        user_id: user.id,
        price_type: priceType,
      },
    });

    return res.status(200).json({
      url: session.url,
      sessionId: session.id,
      amount: session.amount_total,
      currency: session.currency,
    });
  } catch (error) {
    console.error('Stripe checkout error:', error);
    return res.status(500).json({ error: 'Failed to create checkout session' });
  }
}
