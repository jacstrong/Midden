import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/api';
import { toast } from '../store/useToasts';
import { HostedChrome } from '../components/HostedChrome';
import { BANNER_CHANGED, textColorFor } from '../components/ClassificationBanner';

interface AdminBanner {
  text: string;
  color: string;
  locked: boolean;
  updatedAt: string | null;
}

const HEX = /^#[0-9a-f]{6}$/i;
/** Common marking colours, as a starting point. */
const SWATCHES: { label: string; color: string }[] = [
  { label: 'Green', color: '#007a33' },
  { label: 'Blue', color: '#0033a0' },
  { label: 'Red', color: '#c8102e' },
  { label: 'Orange', color: '#ff8c00' },
  { label: 'Yellow', color: '#fce83a' },
  { label: 'Purple', color: '#502b85' },
];

/** Server-wide settings for admins. For now, the classification banner. */
export function SettingsPage() {
  const [loaded, setLoaded] = useState<AdminBanner | null>(null);
  const [text, setText] = useState('');
  const [color, setColor] = useState('#007a33');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api<AdminBanner>('GET', '/api/admin/banner')
      .then((r) => {
        if (!alive) return;
        setLoaded(r);
        setText(r.text);
        setColor(r.color);
      })
      .catch((err: unknown) =>
        toast(err instanceof ApiError ? err.message : 'Could not load settings', 'bad'),
      );
    return () => {
      alive = false;
    };
  }, []);

  const locked = loaded?.locked ?? false;
  const validColor = HEX.test(color);
  const showPreview = validColor && !!text.trim();

  const save = async (e: FormEvent, next = { text, color }): Promise<void> => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const r = await api<AdminBanner>('PUT', '/api/admin/banner', next);
      setLoaded(r);
      setText(r.text);
      setColor(r.color);
      window.dispatchEvent(new Event(BANNER_CHANGED));
      toast(r.text ? 'Banner saved' : 'Banner turned off');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save the banner');
    } finally {
      setBusy(false);
    }
  };

  return (
    <HostedChrome title="Settings">
      <div className="view on" style={{ padding: 14, maxWidth: 760 }}>
        <form className="fs" onSubmit={(e) => void save(e)} data-testid="banner-settings">
          <legend>Classification banner</legend>
          {locked && (
            <div
              className="banner warn"
              style={{ margin: '0 0 12px', textTransform: 'none', letterSpacing: 0, fontSize: 12 }}
              data-testid="banner-locked"
            >
              Set on the server by <code>MIDDEN_BANNER_TEXT</code> and{' '}
              <code>MIDDEN_BANNER_COLOR</code>. Change those to change it.
            </div>
          )}
          <div className="field">
            <label htmlFor="bnText">Text</label>
            <input
              id="bnText"
              type="text"
              maxLength={120}
              placeholder="e.g. UNCLASSIFIED"
              value={text}
              disabled={locked || !loaded}
              onChange={(e) => setText(e.target.value)}
            />
            <div className="hint">
              Shown across the top of every page, including sign-in. Leave empty for no banner.
            </div>
          </div>
          <div className="field">
            <label htmlFor="bnColor">Background colour</label>
            <div className="inline" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <input
                type="color"
                aria-label="Pick background colour"
                value={validColor ? color : '#000000'}
                disabled={locked || !loaded}
                onChange={(e) => setColor(e.target.value)}
                style={{ width: 40, height: 30, padding: 0, flex: '0 0 auto' }}
              />
              <input
                id="bnColor"
                type="text"
                value={color}
                disabled={locked || !loaded}
                onChange={(e) => setColor(e.target.value.trim())}
                style={{ flex: '0 0 110px' }}
              />
              {SWATCHES.map((s) => (
                <button
                  key={s.color}
                  type="button"
                  className="btn sm ghost"
                  disabled={locked || !loaded}
                  title={s.color}
                  aria-label={`${s.label} (${s.color})`}
                  onClick={() => setColor(s.color)}
                >
                  <i
                    style={{
                      display: 'inline-block',
                      width: 10,
                      height: 10,
                      marginRight: 6,
                      background: s.color,
                      verticalAlign: -1,
                    }}
                  />
                  {s.label}
                </button>
              ))}
            </div>
            <div className="hint">Text turns black or white to stay readable.</div>
          </div>
          <div className="field">
            <label>Preview</label>
            <div
              className="classbanner"
              style={{
                position: 'static',
                height: 22,
                cursor: 'default',
                background: showPreview ? color : 'transparent',
                color: showPreview ? textColorFor(color) : 'var(--dim)',
                border: showPreview ? 0 : '1px dashed var(--line2)',
              }}
              data-testid="banner-preview"
            >
              {text.trim() || 'No banner'}
            </div>
          </div>
          {!locked && (
            <div className="inline" style={{ marginTop: 6 }}>
              <button
                className="btn pri"
                type="submit"
                disabled={busy || !loaded || !validColor}
                data-testid="banner-save"
              >
                Save
              </button>
              {loaded?.text && (
                <button
                  className="btn ghost"
                  type="button"
                  disabled={busy}
                  onClick={(e) => void save(e, { text: '', color })}
                >
                  Turn off
                </button>
              )}
            </div>
          )}
          <div className="err">{validColor ? error : 'Use a hex colour like #007a33'}</div>
        </form>
      </div>
    </HostedChrome>
  );
}
