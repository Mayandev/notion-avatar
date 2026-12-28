import { useEffect, useState, useRef, ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useTranslation } from 'next-i18next';
import { teamPlans, teamPrice, teamSource, TeamOrder } from '@/lib/team';
import { preparePhoto, downloadTeam, pngName } from '@/lib/team-files';
import { begin, purchase } from '@/lib/checkout';
import { event } from '@/lib/ga';
import styles from '@/styles/Team.module.css';
import TeamSketch from './TeamSketch';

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
type Preview = Omit<TeamOrder, 'paid_at'>;
type Status = {
  order: TeamOrder;
  ready: number[];
  pending?: boolean;
  url?: string;
};
type Props = {
  children?: ReactNode;
  owner?: string;
  loading: boolean;
  orderId: string;
  cancelId: string;
};
const blank = (n: number): string[] => Array(n).fill('');

function FinishedPreview({ images }: { images: string[] }) {
  const { t } = useTranslation('team');
  const group = images.length - 1;
  const [selected, select] = useState(group);
  return (
    <>
      <img
        className={styles.previewImage}
        src={images[selected]}
        alt={selected === group ? t('group') : pngName(selected, images.length)}
      />
      <div
        className={styles.previewOptions}
        role="group"
        aria-label={t('preview')}
      >
        <button
          type="button"
          aria-pressed={selected === group}
          onClick={() => select(group)}
        >
          {t('group')}
        </button>
        {images.slice(0, group).map((image, i) => (
          <button
            key={pngName(i, images.length)}
            type="button"
            aria-pressed={selected === i}
            onClick={() => select(i)}
          >
            <img src={image} alt={pngName(i, images.length)} />
          </button>
        ))}
      </div>
    </>
  );
}

export default function TeamStudio({
  owner,
  children,
  loading,
  orderId,
  cancelId,
}: Props) {
  const { t } = useTranslation('team');
  const router = useRouter();
  const proof = useRef<HTMLElement>(null);
  const [login, setLogin] = useState(false);
  const [tester, setTester] = useState(false);
  const [history, setHistory] = useState<TeamOrder[]>([]);
  const [photos, setPhotos] = useState<string[]>([]);
  const [consent, setConsent] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const [until, setUntil] = useState('');
  const [transparent, setTransparent] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [order, setOrder] = useState<TeamOrder>();
  const [images, setImages] = useState<string[]>([]);
  const [fallback, setFallback] = useState(false);
  const [drawingSlot, setDrawingSlot] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const batch = order || preview;
  const prefix = `team:${owner}:`;
  const storageKey = prefix + (batch?.id || orderId || cancelId);
  const plan = teamPrice(photos.length);
  const count = preview ? Math.min(3, preview.members) : photos.length;
  const done = images.filter(Boolean).length;
  const complete = !!batch && done === count + 1;
  const missing = photos
    .slice(0, count)
    .filter((p, i) => !p && !images[i]).length;
  const needInput = !!batch && missing > 0;
  const expires = until ? new Date(until).toLocaleString(router.locale) : '';
  const locked = !!until && !preview && !order;
  const analytics = {
    team_source: teamSource(router.query.from),
    language: router.locale || 'en',
  };

  useEffect(() => {
    if (!owner || loading) return undefined;
    let stop = false;
    async function load() {
      let current: Preview;
      let paid: TeamOrder | undefined;
      let readySlots: number[];
      if (orderId) {
        const state = await request<Status>('stripe', {
          action: 'status',
          id: orderId,
        });
        if (stop) return;
        if (state.pending) {
          setError('pending');
          return;
        }
        current = state.order;
        paid = state.order;
        readySlots = state.ready;
        const price = teamPrice(current.members);
        if (price && !paid.test)
          purchase('team', orderId, Math.round(price.price * 100));
      } else {
        const list = await request<{
          orders: TeamOrder[];
          tester?: boolean;
          preview?: Preview;
          ready: number[];
          nextPreview?: string;
        }>('stripe', { action: 'list' });
        if (stop) return;
        setTester(list.tester === true);
        setHistory(list.orders);
        setUntil(list.nextPreview || '');
        // Discard an expired tab draft without touching paid, unfinished orders.
        const old = sessionStorage.getItem(`${prefix}preview`);
        if (old && old !== list.preview?.id) {
          if (!list.orders.some((row) => row.id === old))
            sessionStorage.removeItem(prefix + old);
          sessionStorage.removeItem(`${prefix}preview`);
        }
        if (!list.preview) {
          if (cancelId && !list.nextPreview) {
            const previous = sessionStorage.getItem(prefix + cancelId);
            if (previous) setPhotos(JSON.parse(previous));
          }
          setLoaded(true);
          return;
        }
        current = list.preview;
        readySlots = list.ready;
      }
      const key = prefix + current.id;
      const stored: string[] = JSON.parse(sessionStorage.getItem(key) || '[]');
      const n = orderId ? current.members : Math.min(3, current.members);
      const inputs = blank(current.members).map((_, i) =>
        i < n && readySlots.includes(i) ? '' : stored[i] || '',
      );
      const results = blank(n + 1);
      for (let i = 0; i < readySlots.length; i += 1) {
        const slot = readySlots[i];
        // eslint-disable-next-line no-await-in-loop
        const output = await request<Output>('ai', {
          id: current.id,
          slot,
          preview: !orderId,
          test: paid?.test,
        });
        if (stop) return;
        results[slot] = output.image;
        if (output.fallback) setFallback(true);
      }
      setImages(results);
      if (paid) setOrder(paid);
      else setPreview(current);
      setPhotos(inputs);
      setConsent(
        inputs.slice(0, n).every((p, i) => p || results[i]) &&
          sessionStorage.getItem(`${key}:edit`) !== '1',
      );
      if (!inputs.some(Boolean)) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify(inputs));
      setLoaded(true);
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
  }, [owner, loading, orderId, cancelId, prefix, reload]);

  useEffect(() => {
    if (preview && window.matchMedia('(max-width: 900px)').matches)
      proof.current?.scrollIntoView({ block: 'start' });
  }, [preview]);

  useEffect(() => {
    if (!until || orderId) return undefined;
    const timer = setTimeout(() => {
      setPreview(undefined);
      setUntil('');
      setLoaded(false);
      setImages([]);
      setPhotos([]);
      setConsent(false);
      setFallback(false);
      setReload((value) => value + 1);
    }, Math.max(0, Date.parse(until) - Date.now()));
    return () => clearTimeout(timer);
  }, [until, orderId]);

  async function add(files: File[]) {
    if (!files.length) return;
    setError('');
    if (files.length > (batch ? missing : 15 - photos.length)) {
      setError('invalid');
      return;
    }
    setBusy(true);
    try {
      const next = photos.slice();
      // Decode one full-resolution camera photo at a time.
      for (let i = 0; i < files.length; i += 1) {
        const index = batch
          ? next.findIndex((p, slot) => !p && !images[slot])
          : next.length;
        // eslint-disable-next-line no-await-in-loop
        next[index] = await preparePhoto(files[i]);
      }
      setConsent(false);
      if (batch) {
        sessionStorage.setItem(`${storageKey}:edit`, '1');
        sessionStorage.setItem(storageKey, JSON.stringify(next));
      }
      setPhotos(next);
    } catch {
      setError('invalid');
    } finally {
      setBusy(false);
    }
  }

  async function checkout() {
    if (
      !plan ||
      !owner ||
      !preview ||
      !complete ||
      busy ||
      Date.parse(until) <= Date.now()
    )
      return;
    setBusy(true);
    setError('');
    const { id } = preview;
    try {
      sessionStorage.setItem(`team:${owner}:${id}`, JSON.stringify(photos));
      if (tester) {
        const result = await request<{ unlocked: boolean }>('stripe', {
          action: 'unlock_test',
          id,
          members: photos.length,
        });
        if (!result.unlocked) throw new Error('Test unavailable');
        await router.replace(`/team?order=${id}`);
        return;
      }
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
      if (!url) throw new Error('Expired');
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
      setError('failed');
      setBusy(false);
    }
  }

  async function generate() {
    if (!owner || !plan || !consent || missing || busy || locked) return;
    setError('');
    setBusy(true);
    let current = batch;
    const trial = !order;
    try {
      if (!current) {
        const created = await request<{ preview: Preview }>('stripe', {
          action: 'preview',
          members: photos.length,
          consent: true,
        });
        current = created.preview;
        setPreview(current);
        setUntil(
          new Date(Date.parse(current.created_at) + 86400000).toISOString(),
        );
        sessionStorage.setItem(`${prefix}preview`, current.id);
        event({
          action: 'team_preview_start',
          params: { ...analytics, team_size: photos.length },
        });
      }
      const key = prefix + current.id;
      const n = trial ? Math.min(3, current.members) : current.members;
      const inputs = photos.slice();
      const results = images.length ? images.slice() : blank(n + 1);
      sessionStorage.removeItem(`${key}:edit`);
      if (inputs.some(Boolean))
        sessionStorage.setItem(key, JSON.stringify(inputs));
      for (let slot = 0; slot <= n; slot += 1) {
        if (!results[slot]) {
          setDrawingSlot(slot);
          // eslint-disable-next-line no-await-in-loop
          const output = await request<Output>('ai', {
            id: current.id,
            slot,
            preview: trial,
            test: order?.test,
            photo: slot < n ? inputs[slot] : undefined,
          });
          results[slot] = output.image;
          setImages(results.slice());
          if (slot < n) {
            inputs[slot] = '';
            setPhotos(inputs.slice());
            if (inputs.some(Boolean))
              sessionStorage.setItem(key, JSON.stringify(inputs));
            else sessionStorage.removeItem(key);
          } else setFallback(output.fallback);
        }
      }
      event({
        action: trial ? 'team_preview_complete' : 'team_complete',
        params: { ...analytics, team_size: current.members },
      });
    } catch (e) {
      if (!current && e instanceof Error && e.message === '429') {
        setReload((value) => value + 1);
      } else
        setError(
          e instanceof Error && e.message === '429'
            ? 'limit'
            : trial
            ? 'previewError'
            : 'retry',
        );
    } finally {
      setDrawingSlot(null);
      setBusy(false);
    }
  }
  async function download() {
    setBusy(true);
    setError('');
    try {
      await downloadTeam(images, transparent);
    } catch {
      setError('failed');
    } finally {
      setBusy(false);
    }
  }

  const ready = !!owner && !loading && loaded && !locked;
  return (
    <>
      {preview ? (
        <figure
          ref={proof}
          className={styles.example}
          aria-label={t('preview')}
        >
          <div className={styles.proof}>
            {complete ? (
              <FinishedPreview images={images} />
            ) : (
              <div
                className={styles.stack}
                data-assembling={drawingSlot === count}
              >
                {blank(count).map((_, i) => (
                  <div
                    key={pngName(i, count + 1)}
                    data-waiting={!images[i] && drawingSlot !== i}
                  >
                    {images[i] ? (
                      <img src={images[i]} alt={pngName(i, count + 1)} />
                    ) : drawingSlot === i ? (
                      <TeamSketch />
                    ) : (
                      <span>#{i + 1}</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
          <figcaption>
            {drawingSlot !== null ? (
              <>
                {drawingSlot === count ? t('group') : `#${drawingSlot + 1}`} ·{' '}
                {t('working')}
              </>
            ) : (
              <>
                {t('sample', { n: count })} {fallback && t('fallback')}
              </>
            )}
          </figcaption>
        </figure>
      ) : (
        children
      )}
      <div className={styles.pricing}>
        {(tester || order?.test) && (
          <p className={styles.notice}>{t('testMode')}</p>
        )}
        {!orderId && !preview && !tester && (
          <>
            <p className={styles.notice}>{t('rule')}</p>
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
            {t(orderId ? 'login' : 'preview')} →
          </button>
        )}
        <AuthModal
          isOpen={login}
          onClose={() => {
            sessionStorage.removeItem('auth_redirect');
            setLogin(false);
          }}
        />
        {locked && (
          <p className={styles.notice}>{t('nextPreview', { date: expires })}</p>
        )}
        {ready && (
          <>
            {preview && (
              <p className={styles.notice}>
                {!tester &&
                  preview.members > 3 &&
                  t('rest', { n: preview.members - 3 })}{' '}
                {t('expires', { date: expires })}
              </p>
            )}
            {batch && (
              <p role="status" className="mb-3">
                {complete
                  ? t(
                      preview
                        ? 'unlock'
                        : order?.test
                        ? 'testDone'
                        : 'finished',
                    )
                  : t('progress', { done, total: count + 1 })}
              </p>
            )}
            {complete && order && (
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
            {(!preview || !complete) && (
              <div className={styles.members}>
                {photos.slice(0, count).map((photo, i) => (
                  <div
                    className={styles.member}
                    key={pngName(i, photos.length + 1)}
                  >
                    {images[i] && preview ? (
                      <img src={images[i]} alt={`PNG ${i + 1}`} />
                    ) : images[i] ? (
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
                            setConsent(false);
                            setError('');
                            const next = photos.slice();
                            if (batch) {
                              next[i] = '';
                              sessionStorage.setItem(
                                storageKey,
                                JSON.stringify(next),
                              );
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
            )}
            {((!batch && photos.length < 15) || needInput) && (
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
                <span>＋ {t(batch ? 'restore' : 'add')}</span>
                <small>JPG · PNG · WebP ≤ 15 MB</small>
              </label>
            )}
            {!complete && photos.slice(0, count).some(Boolean) && (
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
            {preview && complete && plan && (
              <button
                type="button"
                className={styles.single}
                disabled={busy}
                onClick={checkout}
              >
                {tester
                  ? t('testUnlock', { n: photos.length })
                  : t('pay', {
                      price: `$${plan.price.toFixed(2)}`,
                      n: photos.length,
                    })}{' '}
                →
              </button>
            )}
            {!complete && photos.length > 0 && (
              <button
                type="button"
                className={styles.single}
                disabled={busy || needInput || !consent || !plan}
                onClick={generate}
              >
                {t(
                  !plan
                    ? 'min'
                    : busy
                    ? 'working'
                    : order
                    ? 'generate'
                    : preview
                    ? 'resume'
                    : 'preview',
                )}
              </button>
            )}
            {preview && complete && !tester && (
              <small className="block mt-3">{t('terms')}</small>
            )}
            {complete && order && (
              <>
                <label className={styles.consent}>
                  <input
                    type="checkbox"
                    checked={transparent}
                    disabled={busy}
                    onChange={(e) => setTransparent(e.target.checked)}
                  />
                  {t('transparent')}
                </label>
                <button
                  type="button"
                  className={styles.single}
                  disabled={busy}
                  onClick={download}
                >
                  ↓ {t('zip')}
                </button>
              </>
            )}
          </>
        )}
        {busy && !batch && (
          <p role="status" className="mt-3">
            {t('loading')}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 text-red-800">
            {t(error)}{' '}
            {!loaded && (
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
                    · {row.members} {t('people')} {row.test && t('testDone')} →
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
    </>
  );
}
