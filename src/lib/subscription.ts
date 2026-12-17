import type { SupabaseClient } from '@supabase/supabase-js';

export interface SubscriptionRow {
  id?: string;
  user_id?: string;
  stripe_subscription_id?: string | null;
  status?: string | null;
  plan_type?: string | null;
  current_period_start?: string | null;
  current_period_end?: string | null;
  cancel_at_period_end?: boolean | null;
}

/**
 * Pure entitlement check. Treat a user as Pro iff:
 *   - plan_type is 'monthly' or 'yearly'
 *   - status is 'active'
 *   - current_period_end is set and still in the future
 *
 * A missing current_period_end means the Stripe webhook failed to record
 * billing dates (was a real bug pre-2026-04 on Stripe API >= 2025-05-28).
 * We fail-safe to NOT Pro so an expired user can never silently keep
 * unlimited access while we wait for a webhook that may never arrive.
 */
export function isProActive(
  sub:
    | Pick<SubscriptionRow, 'plan_type' | 'status' | 'current_period_end'>
    | null
    | undefined,
  now: Date = new Date(),
): boolean {
  if (!sub) return false;
  if (sub.plan_type !== 'monthly' && sub.plan_type !== 'yearly') return false;
  if (sub.status !== 'active') return false;
  if (!sub.current_period_end) return false;
  return new Date(sub.current_period_end) >= now;
}

// A delayed renewal webhook can leave an old expiry in the database.
// Enforce it on reads without overwriting a concurrent Stripe renewal.
export async function getEffectiveSubscription(
  supabase: SupabaseClient,
  userId: string,
): Promise<SubscriptionRow | null> {
  const { data: sub } = await supabase
    .from('subscriptions')
    .select('*')
    .eq('user_id', userId)
    .single();

  if (!sub) return null;

  const isPaidPlan = sub.plan_type === 'monthly' || sub.plan_type === 'yearly';
  const isExpired =
    isPaidPlan &&
    sub.status === 'active' &&
    !!sub.current_period_end &&
    new Date(sub.current_period_end) < new Date();

  if (isExpired) {
    return { ...sub, status: 'canceled', plan_type: 'free' };
  }

  return sub;
}
