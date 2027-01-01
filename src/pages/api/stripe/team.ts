import { isTeamTester } from '@/lib/team-test';
import type { NextApiRequest, NextApiResponse } from 'next';
import Stripe from 'stripe';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { teamPrice } from '@/lib/team';
import { settleTeam } from '@/lib/team-payment';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: '2025-05-28.basil' as Stripe.LatestApiVersion,
});
const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export const config = { api: { bodyParser: { sizeLimit: '4kb' } } };

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'POST') return res.status(405).end();
  if (
    !req.headers['content-type']?.startsWith('application/json') ||
    req.headers['sec-fetch-site'] === 'cross-site'
  )
    return res.status(415).end();
  try {
    const {
      data: { user },
    } = await createClient(req, res).auth.getUser();
    if (!user) return res.status(401).end();
    const db = createServiceClient();
    const { action, id, members, locale } = req.body || {};
    const fields = 'id,members,paid_at,created_at';
    const since = new Date(Date.now() - 86400000).toISOString();
    const available = () =>
      db
        .from('team_previews')
        .select('id,members,created_at')
        .eq('user_id', user.id)
        .is('test_unlocked_at', null)
        .gt('created_at', since);
    const testOrders = () =>
      db
        .from('team_previews')
        .select('id,members,created_at,test_unlocked_at')
        .eq('user_id', user.id)
        .gt(
          'test_unlocked_at',
          new Date(Date.now() - 30 * 86400000).toISOString(),
        );
    const slots = async (key: string) => {
      const result = await db
        .from('team_preview_images')
        .select('slot')
        .eq('order_id', key)
        .not('image', 'is', null);
      if (result.error) throw result.error;
      return result.data.map((item) => item.slot as number);
    };
    if (action === 'preview') {
      if (!teamPrice(members) || req.body.consent !== true)
        return res.status(400).end();
      if (
        !process.env.GEMINI_API_KEY ||
        process.env.TEAM_CHECKOUT_DISABLED === 'true'
      )
        return res.status(503).end();
      const result = await db.rpc('start_team_preview', {
        p_owner: user.id,
        p_members: members,
      });
      if (result.error) throw result.error;
      if (!result.data) return res.status(429).end();
      const row = await available().eq('id', result.data).single();
      if (row.error || !row.data) throw new Error('Preview unavailable');
      return res.json({ preview: row.data });
    }
    if (action === 'list') {
      const { data, error } = await db
        .from('team_orders')
        .select(fields)
        .eq('user_id', user.id)
        .gt('paid_at', new Date(Date.now() - 30 * 86400000).toISOString())
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      const tester = await isTeamTester(db, user);
      const orders = [...data];
      if (tester) {
        const tests = await testOrders()
          .order('test_unlocked_at', { ascending: false })
          .limit(100);
        if (tests.error) throw tests.error;
        orders.unshift(
          ...tests.data.map((row) => ({ ...row, paid_at: null, test: true })),
        );
      }
      const latest = await available()
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (latest.error) throw latest.error;
      const preview = latest.data;
      const paid = preview && data.some((row) => row.id === preview.id);
      return res.json({
        orders,
        tester,
        preview: paid ? null : preview,
        ready: preview && !paid ? await slots(preview.id) : [],
        nextPreview: preview
          ? new Date(Date.parse(preview.created_at) + 86400000).toISOString()
          : null,
      });
    }
    if (
      !['checkout', 'status', 'unlock_test'].includes(action) ||
      typeof id !== 'string' ||
      !uuid.test(id)
    )
      return res.status(400).end();
    if (action === 'unlock_test') {
      if (!(await isTeamTester(db, user))) return res.status(403).end();
      if (!teamPrice(members)) return res.status(400).end();
      if (process.env.TEAM_CHECKOUT_DISABLED === 'true')
        return res.status(503).end();
      const result = await db.rpc('unlock_team_preview', {
        p_order: id,
        p_owner: user.id,
        p_members: members,
        p_session: null,
        p_amount: 0,
        p_test: true,
      });
      if (result.error) throw result.error;
      if (!result.data) return res.status(409).end();
      return res.json({ unlocked: true });
    }
    const { data: order, error } = await db
      .from('team_orders')
      .select(`${fields},session_id,amount`)
      .eq('id', id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (error) throw error;
    if (order) {
      if (action === 'checkout' && order.members !== members)
        return res.status(409).end();
      let paid = order.paid_at;
      if (!paid) {
        const session = await stripe.checkout.sessions.retrieve(
          order.session_id,
        );
        if (
          session.metadata?.user_id !== user.id ||
          session.metadata?.team_id !== id
        )
          throw new Error('Invalid order');
        if (session.payment_status === 'paid')
          paid = await settleTeam(db, session);
        else {
          const plan = teamPrice(order.members);
          const matchesPrice =
            plan &&
            order.amount === Math.round(plan.price * 100) &&
            session.amount_total === order.amount &&
            session.currency === 'usd';
          return res.json({
            pending: true,
            url: session.status === 'open' && matchesPrice ? session.url : null,
          });
        }
      }
      if (Date.parse(paid) < Date.now() - 30 * 86400000)
        return res.status(410).end();
      const images = await db
        .from('team_images')
        .select('slot')
        .eq('order_id', id)
        .not('image', 'is', null);
      if (images.error) throw images.error;
      return res.json({
        order: {
          id,
          members: order.members,
          amount: order.amount,
          paid_at: paid,
          created_at: order.created_at,
        },
        ready: images.data.map((i) => i.slot),
      });
    }
    if (action === 'status' && (await isTeamTester(db, user))) {
      const test = await testOrders().eq('id', id).maybeSingle();
      if (test.error) throw test.error;
      if (test.data)
        return res.json({
          order: { ...test.data, paid_at: null, test: true },
          ready: await slots(id),
        });
    }
    if (action !== 'checkout') return res.status(404).end();
    if (await isTeamTester(db, user)) return res.status(409).end();
    const plan = teamPrice(members);
    if (
      !plan ||
      typeof locale !== 'string' ||
      !['en', 'zh', 'zh-TW', 'ko', 'ja', 'es', 'fr', 'de', 'ru', 'pt'].includes(
        locale,
      )
    )
      return res.status(400).end();
    if (
      !process.env.GEMINI_API_KEY ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.TEAM_CHECKOUT_DISABLED === 'true'
    )
      return res.status(503).end();
    if (
      process.env.VERCEL_ENV === 'preview' &&
      !process.env.STRIPE_SECRET_KEY?.startsWith('sk_test_')
    )
      return res.status(403).end();
    // Bind checkout to the owner's completed sample and original team size.
    // Existing Stripe sessions and paid orders above remain recoverable.
    const sample = await available().eq('id', id).maybeSingle();
    if (sample.error) throw sample.error;
    if (!sample.data || sample.data.members !== members)
      return res.status(403).end();
    const ready = await slots(id);
    if (
      !Array.from({ length: Math.min(members, 3) + 1 }, (_, i) => i).every(
        (i) => ready.includes(i),
      )
    )
      return res.status(409).end();
    const recent = await db
      .from('team_orders')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .is('paid_at', null)
      .gt('created_at', new Date(Date.now() - 3600000).toISOString());
    if (recent.error) throw recent.error;
    if ((recent.count || 0) >= 20) return res.status(429).end();
    const page = new URL(
      `${locale === 'en' ? '' : `/${locale}`}/team`,
      process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_URL
        ? `https://${process.env.VERCEL_URL}`
        : process.env.NEXT_PUBLIC_URL || 'https://notion-avatar.app',
    ).href;
    const amount = Math.round(plan.price * 100);
    const session = await stripe.checkout.sessions.create(
      {
        mode: 'payment',
        payment_method_types: ['card'],
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: 'usd',
              unit_amount: amount,
              product_data: {
                name: `Notion Avatar · ${members} team portraits + group image`,
                description:
                  'One batch, one image per person. Download within 30 days.',
              },
            },
          },
        ],
        metadata: {
          user_id: user.id,
          team_id: id,
          price_type: 'team',
          members: String(members),
        },
        success_url: `${page}?order=${id}`,
        cancel_url: `${page}?cancel=${id}`,
      },
      { idempotencyKey: `team-${user.id}-${id}` },
    );
    if (!session.url) throw new Error('No checkout URL');
    const saved = await db.rpc('unlock_team_preview', {
      p_order: id,
      p_owner: user.id,
      p_members: members,
      p_session: session.id,
      p_amount: amount,
      p_test: false,
    });
    if (saved.error || !saved.data) throw new Error('Order unavailable');
    return res.json({ url: session.url });
  } catch {
    return res.status(503).end();
  }
}
