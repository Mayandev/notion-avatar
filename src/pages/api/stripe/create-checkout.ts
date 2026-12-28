import type { NextApiRequest, NextApiResponse } from 'next';
import Stripe from 'stripe';
import { createClient } from '@/lib/supabase/server';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: '2025-05-28.basil' as Stripe.LatestApiVersion,
});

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

    const { priceType } = req.body; // 'monthly', 'yearly', or 'credits'

    if (!['monthly', 'yearly', 'credits'].includes(priceType)) {
      return res.status(400).json({ error: 'Invalid price type' });
    }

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

    // Determine the price ID and mode based on type
    let priceId: string | undefined;
    let checkoutMode: 'subscription' | 'payment';

    if (priceType === 'monthly') {
      priceId = process.env.STRIPE_MONTHLY_PRICE_ID;
      checkoutMode = 'subscription';
    } else if (priceType === 'yearly') {
      priceId = process.env.STRIPE_YEARLY_PRICE_ID;
      checkoutMode = 'subscription';
    } else {
      priceId = process.env.STRIPE_CREDITS_PRICE_ID;
      checkoutMode = 'payment';
    }

    if (!priceId) {
      return res.status(500).json({ error: 'Price not configured' });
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
      mode: checkoutMode,
      subscription_data:
        checkoutMode === 'subscription'
          ? { metadata: { user_id: user.id } }
          : undefined,
      payment_method_types: ['card'],
      line_items: [
        {
          price: priceId,
          quantity: 1,
        },
      ],
      success_url: `${origin}${prefix}/ai-generator?success=true`,
      cancel_url: `${origin}${prefix}/pricing?canceled=true`,
      metadata: {
        user_id: user.id,
        price_type: priceType,
      },
    });

    return res.status(200).json({ url: session.url, sessionId: session.id });
  } catch (error) {
    console.error('Stripe checkout error:', error);
    return res.status(500).json({ error: 'Failed to create checkout session' });
  }
}
