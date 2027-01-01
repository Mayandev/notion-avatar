import type Stripe from 'stripe';
import type { createServiceClient } from './supabase/server';
import { teamPrice } from './team';

export async function settleTeam(
  db: ReturnType<typeof createServiceClient>,
  session: Stripe.Checkout.Session,
) {
  const {
    team_id: id,
    user_id: owner,
    price_type: type,
    members,
  } = session.metadata || {};
  const n = Number(members);
  const plan = teamPrice(n);
  // Old sessions can settle only against the exact amount in their order.
  const legacySmallTeam = plan?.seats === 5 && session.amount_total === 999;
  const intent =
    typeof session.payment_intent === 'string'
      ? session.payment_intent
      : session.payment_intent?.id;
  if (
    !id ||
    !owner ||
    type !== 'team' ||
    !plan ||
    session.mode !== 'payment' ||
    session.payment_status !== 'paid' ||
    session.currency !== 'usd' ||
    (!legacySmallTeam &&
      session.amount_total !== Math.round(plan.price * 100)) ||
    !intent
  )
    throw new Error('Invalid team checkout');
  const { data, error } = await db
    .from('team_orders')
    .update({ payment_intent: intent, paid_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', owner)
    .eq('session_id', session.id)
    .eq('members', n)
    .eq('amount', session.amount_total)
    .select('paid_at')
    .single();
  if (error || !data?.paid_at) throw new Error('Team order mismatch');
  return data.paid_at as string;
}
