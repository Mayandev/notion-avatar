import type { NextApiRequest, NextApiResponse } from 'next';
import Stripe from 'stripe';
import { createClient } from '@/lib/supabase/server';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || '', {
  apiVersion: '2025-05-28.basil' as Stripe.LatestApiVersion,
});

// Read only. The signed Stripe webhook remains responsible for fulfillment.
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'POST') return res.status(405).end();
  const id = req.body?.sessionId;
  if (
    !req.headers['content-type']?.startsWith('application/json') ||
    typeof id !== 'string' ||
    !/^cs_(test|live)_[A-Za-z0-9]{10,200}$/.test(id)
  )
    return res.status(400).end();
  try {
    const {
      data: { user },
    } = await createClient(req, res).auth.getUser();
    if (!user) return res.status(401).end();
    const session = await stripe.checkout.sessions.retrieve(id);
    const product = session.metadata?.price_type;
    if (
      session.metadata?.user_id !== user.id ||
      !product ||
      !['monthly', 'yearly', 'credits'].includes(product)
    )
      return res.status(404).end();
    if (
      session.payment_status !== 'paid' ||
      !session.amount_total ||
      !session.currency
    )
      return res.json({ paid: false });
    return res.json({
      paid: true,
      product,
      amount: session.amount_total,
      currency: session.currency,
    });
  } catch {
    return res.status(503).end();
  }
}
