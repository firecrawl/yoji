// First run (no Convex URL yet), the screen shown when Convex refuses this Mac, and the one asking for a sign-in again
// when the Keychain wouldn't give it back. A device connects by signing in to its yoji account with a code.
import { useState, type ReactElement, type ReactNode } from 'react';
import type { ConfigState, SignInResult } from '../../shared/bridge';
import { ClaimWaiting, useSignIn } from './ClaimWait';
import { Logo } from './icons';
import { setConfig, useConfig } from './config';
import { connect } from './data';
import { bridge } from './platform';
import { t, type Translate } from '../../shared/i18n';
import { refusedSignIn } from '../../shared/pairing';
import { plainError } from '../../shared/plainError';
import en from '../../shared/i18n/locales/en/shell';
import { useT } from '../../shared/i18n/react';

/** The English text, which tests read; the screen shows it in the language in use. */
export const UNREADABLE_SESSION = en['shell.setup.unreadable'];

export function setupCopy(cfg: ConfigState | null, error?: string | null, tr: Translate = t): { intro: string; error: string | null } {
  if (cfg?.sessionUnreadable) return { intro: tr('shell.setup.signInAgain'), error: tr('shell.setup.unreadable') };
  // A Mac that isn't signed in is refused until it is; that's the sign-in form's job, not an error.
  const signedOut = !cfg?.account && refusedSignIn(error);
  return { intro: tr('shell.setup.intro'), error: signedOut ? null : error || null };
}

export type ServerInput = { url: string; code: string };

/**
 * The deployment URL and a sign-in code (a pairing code, or the claim code). Setup opens on it, and so does Add
 * account. `submit` signs in and answers how it went; `done` runs once signed in, also after the owner's yes.
 */
export function ServerForm({ head, intro, error, initial, submit, done, onCancel }: { head: ReactNode; intro: string; error?: string | null; initial: { url: string }; submit: (input: ServerInput) => Promise<SignInResult>; done: () => void | Promise<void>; onCancel?: () => void }): ReactElement {
  const [url, setUrl] = useState(initial.url);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const { wait, run } = useSignIn();
  const t = useT();
  const go = async () => {
    if (!url.trim() || busy) return;
    setBusy(true);
    setFailed(null);
    const why = await run(() => submit({ url: url.trim(), code }));
    setBusy(false);
    if (why !== null) return setFailed(why || null);
    setCode('');
    await done();
  };
  const shown = failed ?? error ?? null;
  if (wait) {
    return (
      <div className="pop setup-card">
        {head}
        <ClaimWaiting wait={wait} />
      </div>
    );
  }
  return (
    <form
      className="pop setup-card"
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
    >
      {head}
      <p className="setup-p">{intro}</p>
      <label className="set-row stack">
        <span className="set-k">{t('settings.connection.url')}</span>
        <input className="set-in" autoFocus={!initial.url} value={url} spellCheck={false} placeholder="https://your-deployment.convex.cloud" onChange={(e) => setUrl(e.target.value)} />
      </label>
      <label className="set-row stack">
        <span className="set-k">{t('settings.devices.code')}</span>
        <input className="set-in" autoFocus={!!initial.url} value={code} spellCheck={false} autoCapitalize="characters" autoComplete="one-time-code" placeholder="XXXX-XXXX" onChange={(e) => setCode(e.target.value)} />
      </label>
      <p className="setup-hint">{t('settings.devices.codeHint')}</p>
      {shown ? <div className="set-err">{plainError(shown)}</div> : null}
      <div className="setup-foot">
        {onCancel ? (
          <button type="button" className="btn ghost setup-go" onClick={onCancel}>
            {t('settings.cancel')}
          </button>
        ) : null}
        <button className={`btn pri ${onCancel ? '' : 'setup-go'}`} type="submit" disabled={!url.trim() || busy || !code.trim()}>
          {busy ? t('settings.devices.signingIn') : t('settings.devices.signIn')}
        </button>
      </div>
    </form>
  );
}

export function Setup({ error }: { error?: string | null }): ReactElement {
  const cfg = useConfig();
  const copy = setupCopy(cfg, error, useT());
  const done = async () => {
    const next = await bridge.getConfig();
    setConfig(next);
    connect(next.convexUrl, !!next.account);
  };
  return (
    <div className="setup">
      <div className="side-top setup-drag" />
      <ServerForm
        head={
          <div className="brand">
            <Logo />yoji
          </div>
        }
        intro={copy.intro}
        error={copy.error}
        initial={{ url: cfg?.convexUrl || (import.meta.env.DEV && (import.meta.env.VITE_CONVEX_URL as string | undefined)) || '' }}
        submit={(input) => bridge.signIn({ url: input.url, code: input.code })}
        done={done}
      />
    </div>
  );
}
