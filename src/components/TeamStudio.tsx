import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useTranslation } from 'next-i18next';
import { teamPlans, teamPrice, teamSource, TeamOrder } from '@/lib/team';
import { preparePhoto, downloadTeam, pngName } from '@/lib/team-files';
import { begin, purchase } from '@/lib/checkout';
import { event } from '@/lib/ga';
import styles from '@/styles/Team.module.css';

const AuthModal = dynamic(() => import('@/components/Auth/AuthModal'), {
  ssr: false,
});

async function request<T>(
  path: 'ai' | 'stripe',
  body: Record<string, unknown>,
): Promise<T> {
  const res = await fetch(`/api/${path}/team`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}
type Output = { image: string; fallback: boolean };
type Status = {
  order: TeamOrder;
  ready: number[];
  pending?: boolean;
  url?: string;
};
type Props = {
  owner?: string;
  loading: boolean;
  orderId: string;
  cancelId: string;
};
const blank = (n: number): string[] => Array(n).fill('');

export default function TeamStudio({
  owner,
  loading,
  orderId,
  cancelId,
}: Props) {
  const { t } = useTranslation('team');
  const router = useRouter();
  const [login, setLogin] = useState(false);
  const [history, setHistory] = useState<TeamOrder[]>([]);
  const [photos, setPhotos] = useState<string[]>([]);
  const [consent, setConsent] = useState(false);
  const [draft, setDraft] = useState('');
  const [order, setOrder] = useState<TeamOrder>();
  const [images, setImages] = useState<string[]>([]);
  const [fallback, setFallback] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const storageKey = `team:${owner}:${orderId || cancelId}`;
  const plan = teamPrice(photos.length);
  const done = images.filter(Boolean).length;
  const complete = !!order && done === order.members + 1;
  const missing = photos.filter((p, i) => !p && !images[i]).length;
  const needInput = !!order && missing > 0;

  useEffect(() => {
    if (!owner || loading) return undefined;
    let stop = false;
    async function load() {
      if (!orderId) {
        const list = await request<{ orders: TeamOrder[] }>('stripe', {
          action: 'list',
        });
        if (!stop) setHistory(list.orders);
      }
      if (!orderId && !cancelId) return;
      const stored: string[] = JSON.parse(
        sessionStorage.getItem(storageKey) || '[]',
      );
      if (cancelId && !orderId) {
        if (!stop) {
          setPhotos(stored);
          setDraft(cancelId);
          sessionStorage.removeItem(storageKey);
        }
        return;
      }
      const state = await request<Status>('stripe', {
        action: 'status',
        id: orderId,
      });
      if (stop) return;
      if (state.pending) {
        setError('pending');
        return;
      }
      const n = state.order.members;
      const price = teamPrice(n);
      if (price) purchase('team', orderId, Math.round(price.price * 100));
      const inputs = blank(n).map((_, i) =>
        state.ready.includes(i) ? '' : stored[i] || '',
      );
      const results = blank(n + 1);
      // Keep only one large PNG response in flight at a time on mobile.
      for (let i = 0; i < state.ready.length; i += 1) {
        const slot = state.ready[i];
        // eslint-disable-next-line no-await-in-loop
        const output = await request<Output>('ai', { id: orderId, slot });
        if (stop) return;
        results[slot] = output.image;
        if (output.fallback) setFallback(true);
      }
      setImages(results);
      setOrder(state.order);
      setPhotos(inputs);
      setConsent(
        inputs.every((p, i) => p || results[i]) &&
          sessionStorage.getItem(`${storageKey}:edit`) !== '1',
      );
      if (!inputs.some(Boolean)) sessionStorage.removeItem(storageKey);
      else sessionStorage.setItem(storageKey, JSON.stringify(inputs));
    }
    setBusy(true);
    setError('');
    load()
      .catch(() => {
        if (!stop) setError('failed');
      })
      .finally(() => {
        if (!stop) setBusy(false);
      });
    return () => {
      stop = true;
    };
  }, [owner, loading, orderId, cancelId, storageKey, reload]);

  async function add(files: File[]) {
    if (!files.length) return;
    setError('');
    if (files.length > (order ? missing : 15 - photos.length)) {
      setError('invalid');
      return;
    }
    setBusy(true);
    try {
      const next = photos.slice();
      // Decode one full-resolution camera photo at a time.
      for (let i = 0; i < files.length; i += 1) {
        const index = order
          ? next.findIndex((p, slot) => !p && !images[slot])
          : next.length;
        // eslint-disable-next-line no-await-in-loop
        next[index] = await preparePhoto(files[i]);
      }
      setConsent(false);
      if (order) {
        sessionStorage.setItem(`${storageKey}:edit`, '1');
        sessionStorage.setItem(storageKey, JSON.stringify(next));
      }
      setPhotos(next);
      setDraft('');
    } catch {
      setError('invalid');
    } finally {
      setBusy(false);
    }
  }

  async function checkout() {
    if (!plan || !owner || !consent || busy) return;
    setBusy(true);
    setError('');
    const id = draft || crypto.randomUUID();
    try {
      setDraft(id);
      sessionStorage.setItem(`team:${owner}:${id}`, JSON.stringify(photos));
      const { url, order: paid } = await request<Status>('stripe', {
        action: 'checkout',
        members: photos.length,
        id,
        locale: router.locale || 'en',
      });
      if (paid) {
        await router.replace(`/team?order=${id}`);
        return;
      }
      if (!url) {
        setDraft('');
        sessionStorage.removeItem(`team:${owner}:${id}`);
        throw new Error('Expired');
      }
      event({
        action: 'team_checkout',
        params: {
          team_source: teamSource(router.query.from),
          team_size: photos.length,
          language: router.locale || 'en',
        },
      });
      begin('team', id, teamSource(router.query.from), plan.price);
      window.location.assign(url);
    } catch {
      sessionStorage.removeItem(`team:${owner}:${id}`);
      setError('failed');
      setBusy(false);
    }
  }

  async function generate() {
    if (!order || missing || !consent || busy) return;
    setBusy(true);
    setError('');
    const inputs = photos.slice();
    const results = images.slice();
    try {
      // The group must run last. Commit progress before the next model call.
      sessionStorage.removeItem(`${storageKey}:edit`);
      const pending = results.map((_, i) => i).filter((i) => !results[i]);
      for (let i = 0; i < pending.length; i += 1) {
        const slot = pending[i];
        // eslint-disable-next-line no-await-in-loop
        const output = await request<Output>('ai', {
          id: order.id,
          slot,
          photo: inputs[slot],
        });
        results[slot] = output.image;
        setImages(results.slice());
        if (slot < order.members) {
          inputs[slot] = '';
          setPhotos(inputs.slice());
          if (inputs.some(Boolean))
            sessionStorage.setItem(storageKey, JSON.stringify(inputs));
          else sessionStorage.removeItem(storageKey);
        } else setFallback(output.fallback);
      }
      event({
        action: 'team_complete',
        params: { team_size: order.members, language: router.locale || 'en' },
      });
    } catch (e) {
      setError(e instanceof Error && e.message === '429' ? 'limit' : 'retry');
    } finally {
      setBusy(false);
    }
  }

  const ready = !!owner && !loading && (!orderId || !!order);
  return (
    <div className={styles.pricing}>
      {!orderId && (
        <>
          <p className="mb-2">{t('price')}</p>
          <div className="grid grid-cols-2 gap-3">
            {teamPlans.map((item) => (
              <div
                key={item.seats}
                className={styles.plan}
                data-active={plan === item}
              >
                <span>
                  {item.seats === 5 ? '2–5' : '6–15'} {t('people')}
                </span>
                <strong>${item.price.toFixed(2)}</strong>
              </div>
            ))}
          </div>
          <small className="block mt-3">{t('terms')}</small>
        </>
      )}
      {!owner && (
        <button
          type="button"
          className={styles.single}
          disabled={loading}
          onClick={() => {
            sessionStorage.setItem(
              'auth_redirect',
              window.location.pathname + window.location.search,
            );
            setLogin(true);
          }}
        >
          {t('login')} →
        </button>
      )}
      <AuthModal
        isOpen={login}
        onClose={() => {
          sessionStorage.removeItem('auth_redirect');
          setLogin(false);
        }}
      />
      {ready && (
        <>
          {order && (
            <p role="status" className="mb-3">
              {complete
                ? t('finished')
                : t('progress', { done, total: order.members + 1 })}
            </p>
          )}
          {complete && (
            <>
              <a
                href={images[photos.length]}
                download="team.png"
                className={styles.group}
              >
                <img src={images[photos.length]} alt={t('group')} />
              </a>
              {fallback && <p>{t('fallback')}</p>}
            </>
          )}
          <div className={styles.members}>
            {photos.map((photo, i) => (
              <div
                className={styles.member}
                key={pngName(i, photos.length + 1)}
              >
                {images[i] ? (
                  <a href={images[i]} download={pngName(i, images.length)}>
                    <img src={images[i]} alt={`PNG ${i + 1}`} />
                  </a>
                ) : photo ? (
                  <>
                    <img src={photo} alt={String(i + 1)} />
                    <button
                      type="button"
                      aria-label={`${t('remove')} ${i + 1}`}
                      disabled={busy}
                      onClick={() => {
                        setDraft('');
                        setConsent(false);
                        setError('');
                        const next = photos.slice();
                        if (order) {
                          next[i] = '';
                          sessionStorage.removeItem(storageKey);
                        } else next.splice(i, 1);
                        setPhotos(next);
                      }}
                    >
                      ×
                    </button>
                  </>
                ) : (
                  <span>#{i + 1}</span>
                )}
              </div>
            ))}
          </div>
          {((!order && photos.length < 15) || needInput) && (
            <label className={styles.drop}>
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp"
                disabled={busy}
                onChange={(e) => {
                  add(Array.from(e.target.files || []));
                  e.target.value = '';
                }}
              />
              <span>＋ {t(order ? 'restore' : 'add')}</span>
              <small>JPG · PNG · WebP ≤ 15 MB</small>
            </label>
          )}
          {!complete && photos.some(Boolean) && (
            <label className={styles.consent}>
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                disabled={busy}
              />
              <span>
                {t('consent')}{' '}
                <Link
                  className="underline"
                  href="/privacy-policy"
                  target="_blank"
                >
                  {t('privacy')}
                </Link>
              </span>
            </label>
          )}
          {!order && photos.length > 0 && (
            <button
              type="button"
              className={styles.single}
              disabled={busy || !plan || !consent}
              onClick={checkout}
            >
              {plan
                ? t('pay', {
                    price: `$${plan.price.toFixed(2)}`,
                    n: photos.length,
                  })
                : t('min')}
            </button>
          )}
          {order && !complete && (
            <button
              type="button"
              className={styles.single}
              disabled={busy || needInput || !consent}
              onClick={generate}
            >
              {t(busy ? 'working' : 'generate')}
            </button>
          )}
          {complete && (
            <button
              type="button"
              className={styles.single}
              onClick={() =>
                downloadTeam(images).catch(() => setError('failed'))
              }
            >
              ↓ {t('zip')}
            </button>
          )}
        </>
      )}
      {busy && !order && (
        <p role="status" className="mt-3">
          {t('loading')}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-red-800">
          {t(error)}{' '}
          {orderId && !order && (
            <button
              type="button"
              className="underline"
              onClick={() => setReload(reload + 1)}
            >
              {t('check')}
            </button>
          )}
        </p>
      )}
      {orderId ? (
        <Link href="/team" className="block mt-4 underline">
          {t('back')}
        </Link>
      ) : (
        <>
          {history.length > 0 && (
            <div className={styles.history}>
              <h2>{t('history')}</h2>
              {history.map((row) => (
                <Link key={row.id} href={`/team?order=${row.id}`}>
                  {new Date(row.paid_at || row.created_at).toLocaleString(
                    router.locale,
                  )}{' '}
                  · {row.members} {t('people')} →
                </Link>
              ))}
            </div>
          )}
          <Link className="block mt-4 text-sm underline" href="/ai-generator">
            {t('single')} →
          </Link>
        </>
      )}
    </div>
  );
}
