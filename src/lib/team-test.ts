import type { createServiceClient } from './supabase/server';

// Membership is managed in the database, never via client claims or email text.
export async function isTeamTester(
  db: ReturnType<typeof createServiceClient>,
  user: { id: string; email_confirmed_at?: string },
) {
  if (process.env.VERCEL_ENV !== 'preview' || !user.email_confirmed_at)
    return false;
  const { data, error } = await db
    .from('team_preview_testers')
    .select('user_id')
    .eq('user_id', user.id)
    .maybeSingle();
  if (error) throw error;
  return data?.user_id === user.id;
}
