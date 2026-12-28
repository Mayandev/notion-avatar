import { isTeamTester } from '@/lib/team-test';
import type { NextApiRequest, NextApiResponse } from 'next';
import { watermarkedPreview } from '@/lib/team-preview';
import { randomUUID } from 'crypto';
import sharp from 'sharp';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { teamMember, teamPortrait } from '@/lib/team-portrait';

export const config = {
  api: { bodyParser: { sizeLimit: '1mb' } },
  maxDuration: 60,
};

async function normalize(input: unknown) {
  if (typeof input !== 'string' || !input.startsWith('data:image/jpeg;base64,'))
    return null;
  try {
    const photo = sharp(Buffer.from(input.slice(23), 'base64'), {
      limitInputPixels: 2048 * 2048,
    });
    if ((await photo.metadata()).format !== 'jpeg') return null;
    const buf = await photo
      .rotate()
      .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 90 })
      .toBuffer();
    return `data:image/jpeg;base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

// Strip the source pixels on the server. Never send a clean PNG on the preview path.
async function forDisplay(
  result: { image: string; fallback: boolean },
  preview: boolean,
  group: boolean,
) {
  if (!preview) return result;
  const image = await watermarkedPreview(result.image, group);
  return { image, fallback: result.fallback };
}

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
  const { id, slot, photo } = req.body || {};
  if (
    typeof id !== 'string' ||
    !/^[0-9a-f-]{36}$/i.test(id) ||
    !Number.isInteger(slot) ||
    slot < 0 ||
    slot > 15
  )
    return res.status(400).end();
  try {
    const {
      data: { user },
    } = await createClient(req, res).auth.getUser();
    if (!user) return res.status(401).end();
    const db = createServiceClient();
    const preview = req.body.preview === true;
    const test = req.body.test === true;
    if (test && (preview || !(await isTeamTester(db, user))))
      return res.status(403).end();
    const sample = preview || test;
    const table = sample ? 'team_preview_images' : 'team_images';
    const query = db
      .from(sample ? 'team_previews' : 'team_orders')
      .select('members')
      .eq('id', id)
      .eq('user_id', user.id)
      .gt(
        preview ? 'created_at' : test ? 'test_unlocked_at' : 'paid_at',
        new Date(Date.now() - (preview ? 1 : 30) * 86400000).toISOString(),
      );
    if (preview) query.is('test_unlocked_at', null);
    const { data: order, error } = await query.maybeSingle();
    if (error) throw error;
    if (!order) return res.status(403).end();
    const count = preview ? Math.min(order.members, 3) : order.members;
    if (slot > count) return res.status(403).end();
    const group = slot === count;
    const fetchSaved = async () => {
      const result = await db
        .from(table)
        .select('image,fallback')
        .eq('order_id', id)
        .eq('slot', slot)
        .maybeSingle();
      if (result.error) throw result.error;
      return result.data;
    };
    const saved = await fetchSaved();
    if (saved?.image) return res.json(await forDisplay(saved, preview, group));
    if (sample && process.env.TEAM_CHECKOUT_DISABLED === 'true')
      return res.status(503).end();
    const input = group ? null : await normalize(photo);
    if (!group && !input) return res.status(400).end();
    const lease = randomUUID();
    const claim = await db.rpc(
      sample ? 'claim_team_preview_image' : 'claim_team_image',
      {
        p_order: id,
        p_owner: user.id,
        p_slot: slot,
        p_lease: lease,
        ...(sample ? { p_test: test } : {}),
      },
    );
    if (claim.error) throw claim.error;
    if (claim.data === 'ready') {
      const completed = await fetchSaved();
      if (!completed?.image) return res.status(409).end();
      return res.json(await forDisplay(completed, preview, group));
    }
    if (claim.data === 'limit') return res.status(429).end();
    if (claim.data !== 'claimed') return res.status(409).end();
    const update = (result?: { image: string; fallback: boolean }) =>
      db
        .from(table)
        .update({ lease: null, ...result })
        .eq('order_id', id)
        .eq('slot', slot)
        .eq('lease', lease);
    try {
      let result;
      if (input) result = await teamMember(input);
      else {
        const refs = await db
          .from(table)
          .select('slot,image')
          .eq('order_id', id)
          .lt('slot', slot)
          .order('slot');
        if (refs.error || refs.data.length !== slot)
          throw new Error('Missing portraits');
        result = await teamPortrait(refs.data.map((row) => row.image));
      }
      const write = await update(result).select('slot').single();
      if (write.error || !write.data) throw new Error('Unable to save');
      return res.json(await forDisplay(result, preview, group));
    } catch (e) {
      await update();
      throw e;
    }
  } catch {
    return res.status(503).end();
  }
}
