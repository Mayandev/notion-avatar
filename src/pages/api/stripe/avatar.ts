import type { NextApiRequest, NextApiResponse } from 'next';
import Stripe from 'stripe';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { AVATAR_PRICE_CENTS, openOffer, settleUnlock } from '@/lib/unlock';
import { addWatermark } from '@/lib/watermark';

export const config = { api: { bodyParser: { sizeLimit: '2500kb' } } };
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: '2025-05-28.basil' as Stripe.LatestApiVersion,
});

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'POST') return res.status(405).end();
  if (!req.headers['content-type']?.startsWith('application/json'))
    return res.status(415).end();
  try {
    const {
      data: { user },
    } = await createClient(req, res).auth.getUser();
    if (!user) return res.status(401).end();
    const db = createServiceClient();
    const { offer, order, checkout, locale } = req.body || {};
    if (
      checkout === true &&
      process.env.VERCEL_ENV === 'preview' &&
      !process.env.STRIPE_SECRET_KEY?.startsWith('sk_test_')
    )
      return res.status(403).end();
    let id = order;
    if (checkout === true && process.env.AVATAR_UNLOCK_ENABLED !== 'true')
      return res.status(403).end();
    if (offer && checkout === true) {
      let decoded;
      try {
        decoded = openOffer(user.id, offer);
      } catch {
        return res.status(400).end();
      }
      id = decoded.id;
      const { error } = await db.from('avatar_unlocks').upsert(
        {
          id,
          image: decoded.image,
          user_id: user.id,
          ...(decoded.secondOf ? { second_of: decoded.secondOf } : {}),
        },
        { onConflict: 'id', ignoreDuplicates: true },
      );
      if (error) throw error;
    }
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id))
      return res.status(400).end();
    const orders = () => db.from('avatar_unlocks');
    const { data: row, error } = await orders()
      .select('image,session_id,paid_at,created_at')
      .eq('id', id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (error) throw error;
    if (!row) return res.status(404).end();
    if (row.paid_at) return res.json({ image: row.image, paid: true });
    if (row.session_id) {
      const session = await stripe.checkout.sessions.retrieve(row.session_id);
      if (session.payment_status === 'paid') {
        if (
          session.metadata?.avatar_id !== id ||
          session.metadata?.user_id !== user.id
        )
          throw new Error('Invalid order');
        await settleUnlock(db, session);
        return res.json({ image: row.image, paid: true });
      }
      if (checkout !== true) {
        const image = await addWatermark(row.image);
        if (image === row.image) throw new Error('Preview unavailable');
        return res.json({ image, paid: false, order: id });
      }
      if (
        session.status !== 'open' ||
        !session.url ||
        session.amount_total !== AVATAR_PRICE_CENTS ||
        session.currency !== 'usd'
      )
        return res.status(409).end();
      return res.json({
        url: session.url,
        order: id,
        amount: AVATAR_PRICE_CENTS,
      });
    }
    if (checkout !== true || Date.now() - Date.parse(row.created_at) > 3600000)
      return res.status(409).end();
    const page = new URL(
      typeof locale === 'string' &&
      ['zh', 'zh-TW', 'ja', 'ko', 'es', 'fr', 'de', 'ru', 'pt'].includes(locale)
        ? `/${locale}/ai-generator`
        : '/ai-generator',
      process.env.NEXT_PUBLIC_URL || 'https://notion-avatar.app',
    ).href;
    const session = await stripe.checkout.sessions.create(
      {
        mode: 'payment',
        payment_method_types: ['card'],
        customer_email: user.email,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: 'usd',
              unit_amount: AVATAR_PRICE_CENTS,
              product_data: {
                name: 'One original avatar · No watermark',
                description: 'One-time payment. Download within 30 days.',
              },
            },
          },
        ],
        metadata: {
          user_id: user.id,
          avatar_id: id,
          price_type: 'avatar',
          price_cents: String(AVATAR_PRICE_CENTS),
        },
        success_url: `${page}?unlock=${id}`,
        cancel_url: `${page}?preview=${id}`,
      },
      { idempotencyKey: `avatar-${id}` },
    );
    const saved = await orders()
      .update({ session_id: session.id })
      .eq('id', id)
      .eq('user_id', user.id)
      .select('id')
      .single();
    if (saved.error || !saved.data || !session.url)
      throw new Error('Checkout unavailable');
    return res.json({
      url: session.url,
      order: id,
      amount: AVATAR_PRICE_CENTS,
    });
  } catch {
    console.error('Avatar checkout or recovery failed');
    return res.status(503).end();
  }
}
