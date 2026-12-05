// First run: five steps, each a full window page, from a fresh install (or any computer that isn't signed in) to Tasks.
// Welcome asks one thing: Get started, for someone new to yoji, or I already use yoji. New goes to Connect with Convex,
// which sets their own server up (or, when their Convex account already holds yoji, signs them in as its owner).
// Already-use-yoji pairs with a code from a device that's signed in, and one level deeper, Other ways to sign in takes a
// server's Cloud URL or its deploy key. Then the account step (created on a new server, signed in to on one that has
// an owner, or a confirmation when yoji set the server up itself), your name and email (AboutYou.tsx), and the tools of
// your day, with launch at login, off until you turn it on. The last two are optional. Enter continues and Esc goes back.
//
// No page can trap anyone: every page before sign-in has Back and its other way in on the page itself, and every page
// after it says which account this computer is on, with Use a different account (firstRunExits.test.ts). Every failure
// is said in plain words with a next step (shared/plainError.ts, firstRunErrors.test.ts). A server on an older yoji
// backend than this app (shared/backend.ts) is updated with its deploy key or stopped before anything calls it.
//
// A computer that was signed in when it relaunched mid-flow (an upgrade, a reinstall that kept its app data) opens on
// Welcome back, which names the account and offers Continue or Use a different account, instead of starting over.
// Capy isn't asked for here: only Captains need it, so the starter Captain in Agents explains and connects it the first
// time you go to use one. setupGate's showsFirstRun decides when it shows, and finishing it turns on the
// getting-started checklist on Tasks (GettingStarted, below).
import { createContext, useContext, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { ServerCheck } from '../../shared/bridge';
import type { Provider } from '../../shared/integrations';
import { deploymentName, deploymentUrl, deploymentUrlProblem } from '../../shared/accounts';
import { typedServer } from '../../shared/pairing';
import { plainError } from '../../shared/plainError';
import { DASHBOARD_SETTINGS, SETUP_STEPS, cloudName, readPastedServer, type SetupStep } from '../../shared/deploySetup';
import { showsChecklist } from '../../shared/setupGate';
import { goPage, openQuick } from './actions';
import { Blossom } from './Blossom';
import { setConfig, useConfig } from './config';
import { AboutYou } from './AboutYou';
import { ClaimWaiting, useSignIn } from './ClaimWait';
import { ConvexConnect } from './ConvexConnect';
import { DeploySetup } from './DeploySetup';
import { useModel } from './data';
import { I } from './icons';
import { integrationError, useAgentConnections, useIntegrations } from './integrationsData';
import { PROVIDERS, ProviderGlyph } from './layers/SettingsIntegrations';
import { Switch } from './layers/Switch';
import { bridge, inElectron } from './platform';
import { openSettings, toast } from './store';
import { openTab } from './Tabs';
import { locale, type Key } from '../../shared/i18n';
import { useT } from '../../shared/i18n/react';
import { rich } from '../../shared/i18n/rich';

/**
 * Set for this window while yoji sets the server up and signs in. Signing in first reloads the page (main/index.ts
 * connect: the page's CSP has to reach the new deployment), so this is how the reloaded page knows to confirm the setup
 * on the account step instead of jumping past it.
 */
const SET_UP = 'yoji.firstRun.setUp';

/**
 * Set for this window once it reaches the sign-in step, so the reload that signing in makes lands on the next page. A
 * relaunch starts a new window without it: a computer that's signed in by then gets Welcome back instead.
 */
const IN_FLOW = 'yoji.firstRun.inFlow';

const STEPS: Key[] = ['shell.fr.welcome', 'shell.fr.signIn', 'settings.group.account', 'shell.fr.you', 'shell.fr.yourDay'];

/** Where a step's Back (or Cancel) goes: the footer's left corner, outside the page that slides. */
const BackSlot = createContext<HTMLElement | null>(null);

export function FirstRun(): ReactElement {
  const cfg = useConfig();
  const t = useT();
  const signedIn = !!cfg?.account;
  const [setUp, setSetUp] = useState(() => signedIn && sessionStorage.getItem(SET_UP) === '1');
  const [step, setStep] = useState(() => (signedIn && cfg?.welcome === 'flow' && sessionStorage.getItem(IN_FLOW) === '1' ? (setUp ? 2 : 3) : 0));
  const [dir, setDir] = useState<'fwd' | 'back'>('fwd');
  const [server, setServer] = useState<ServerCheck | null>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [entry, setEntry] = useState<{ way?: Way; n: number }>({ n: 0 });
  const move = (next: number) => {
    setDir(next < step ? 'back' : 'fwd');
    setStep(next);
  };
  const go = (next: number) => {
    if (next >= 1) sessionStorage.setItem(IN_FLOW, '1');
    if (next === 1 && cfg?.welcome !== 'flow') void bridge.saveConfig({ welcome: 'flow' }).then(setConfig);
    if (next === 3) sessionStorage.removeItem(SET_UP);
    move(next);
  };
  const finish = async () => {
    setConfig(await bridge.saveConfig({ welcome: 'checklist' }));
    openTab({ kind: 'tasks' });
  };
  /** Opens the sign-in step on one of its pages: Get started, I already use yoji, or Use a different account. */
  const begin = (way: Way) => {
    sessionStorage.removeItem(SET_UP);
    setSetUp(false);
    setServer(null);
    setEntry((e) => ({ way, n: e.n + 1 }));
    go(1);
  };
  /** Welcome back's update: the account step for this computer's own server, which takes its deploy key. */
  const update = (c: Extract<ServerCheck, { ok: true }>) => {
    setServer(c);
    setEntry((e) => ({ way: 'own', n: e.n + 1 }));
    go(2);
  };
  // A computer that's signed in reaches the account step only from Welcome back's Update, so Back returns there.
  const back = step === 2 && signedIn && !setUp ? () => move(0) : step === 1 || (step === 2 && !setUp) || step === 4 ? () => move(step - 1) : undefined;
  const keys = useRef({ step, back, go, finish });
  keys.current = { step, back, go, finish };
  // On the document, and added before the app's own shortcuts (keyboard.ts, installed by App after this mounts), so
  // Enter and Esc work wherever focus is and no app shortcut runs behind this screen. Fields and buttons keep Enter.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      e.stopImmediatePropagation();
      if (e.defaultPrevented || e.isComposing) return;
      const now = keys.current;
      if (e.key === 'Escape' && now.back) {
        e.preventDefault();
        now.back();
      } else if (e.key === 'Enter' && now.step === 4 && !(e.target instanceof Element && e.target.closest('input, button, textarea, a'))) {
        e.preventDefault();
        void now.finish();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  const other = () => begin('pair');
  return (
    <div className="setup fr">
      <div className="side-top setup-drag" />
      <BackSlot.Provider value={slot}>
        <main className="fr-page" role="group" aria-label={t(STEPS[step])}>
          <div key={step} className={`fr-col ${dir} ${step === 0 ? 'fr-welcome' : ''}`}>
            {step === 0 && signedIn ? (
              <WelcomeBack url={cfg?.convexUrl ?? ''} account={cfg?.account ?? ''} onContinue={() => go(3)} onOther={other} onUpdate={update} />
            ) : step === 0 ? (
              <>
                <Blossom />
                <h1>{t('shell.fr.title')}</h1>
                <p className="fr-lead">{t('shell.fr.lead')}</p>
                <div className="fr-actions fr-two">
                  <button type="button" className="btn pri" autoFocus onClick={() => begin('start')}>
                    {t('shell.fr.start')}
                  </button>
                  <button type="button" className="btn" onClick={() => begin('pair')}>
                    {t('shell.fr.returning')}
                  </button>
                </div>
              </>
            ) : step === 2 && setUp ? (
              <SetUpDone url={cfg?.convexUrl ?? ''} onNext={() => go(3)} onOther={other} />
            ) : step === 1 || (step === 2 && !server?.ok) ? (
              <Server
                key={entry.n}
                initialWay={entry.way}
                check={server}
                onCheck={setServer}
                onNext={() => go(2)}
                onSignedIn={() => {
                  setSetUp(true);
                  go(2);
                }}
                onPaired={() => go(3)}
                back={back}
              />
            ) : step === 2 && server?.ok ? (
              <Account server={server} onNext={() => go(3)} back={back} />
            ) : step === 3 ? (
              <AboutYou onNext={() => go(4)} onOther={other} />
            ) : (
              <YourDay back={back} onFinish={() => void finish()} />
            )}
          </div>
        </main>
      </BackSlot.Provider>
      <footer className="fr-bar">
        <div className="fr-back" ref={setSlot} />
        <div className="fr-steps" aria-label={t('shell.fr.stepOf', { n: step + 1, total: STEPS.length })}>
          {STEPS.map((s, i) => (
            <i key={s} className={i === step ? 'on' : ''} />
          ))}
          <span className="fr-sr">{t('shell.fr.stepNamed', { n: step + 1, total: STEPS.length, name: t(STEPS[step]) })}</span>
        </div>
        <div className="fr-back" />
      </footer>
    </div>
  );
}

/**
 * A computer that's signed in, opened again before first run finished: which account it's on, and the one choice that
 * matters, carrying on with it or using a different one. A server on an older yoji than this app can't carry on as it
 * is, so Continue becomes Update, which takes its deploy key.
 */
function WelcomeBack({ url, account, onContinue, onOther, onUpdate }: { url: string; account: string; onContinue: () => void; onOther: () => void; onUpdate: (c: Extract<ServerCheck, { ok: true }>) => void }): ReactElement {
  const t = useT();
  const [check, setCheck] = useState<ServerCheck | null>(null);
  useEffect(() => {
    let live = true;
    if (url) void bridge.checkServer(url).then((c) => live && setCheck(c));
    return () => {
      live = false;
    };
  }, [url]);
  const older = check?.ok && check.outdated ? check : null;
  const name = cloudName(url) ?? deploymentName(url);
  return (
    <>
      <Blossom />
      <h1>{t('shell.fr.back.title')}</h1>
      <p className="fr-lead">{t('shell.fr.back.lead', { account: account && account !== deploymentName(url) ? account : name })}</p>
      {older ? <Status kind="bad">{t('shell.fr.back.older', { name })}</Status> : null}
      <div className="fr-actions fr-two">
        {older ? (
          <button type="button" className="btn pri" autoFocus onClick={() => onUpdate(older)}>
            {t('shell.fr.back.update')}
          </button>
        ) : (
          <button type="button" className="btn pri" autoFocus onClick={onContinue}>
            {t('shell.continue')}
          </button>
        )}
        <button type="button" className="btn" onClick={onOther}>
          {t('shell.fr.other')}
        </button>
      </div>
    </>
  );
}

/** A page's heading: the step in small type, its title and what it's for. */
export function Head({ eyebrow, title, lead }: { eyebrow: string; title: string; lead?: ReactNode }): ReactElement {
  return (
    <header className="fr-head">
      <span className="fr-eyebrow">{eyebrow}</span>
      <h1>{title}</h1>
      {lead ? <p className="fr-lead">{lead}</p> : null}
    </header>
  );
}

/** A page's buttons, under what they act on, and its Back (or `backLabel`), in the footer's corner. */
export function Foot({ back, backLabel, children }: { back?: () => void; backLabel?: string; children?: ReactNode }): ReactElement {
  const slot = useContext(BackSlot);
  const t = useT();
  return (
    <>
      {children ? <div className="fr-actions">{children}</div> : null}
      {back && slot
        ? createPortal(
            <button type="button" className="btn fr-backbtn" onClick={back}>
              {backLabel ? null : (
                <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                  <path d="M8.5 3L4.5 7l4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
              {backLabel ?? t('shell.back')}
            </button>,
            slot,
          )
        : null}
    </>
  );
}

/**
 * A status line under a field: working, fine or why not, with `commands` set as code. Why not is always in plain words
 * (shared/plainError.ts): whatever a server or the main process said, no raw Convex error reaches the page.
 */
export function Status({ kind, children }: { kind: 'busy' | 'ok' | 'bad'; children: string }): ReactElement {
  const text = kind === 'bad' ? plainError(children) : children;
  return (
    <div className={`fr-status ${kind}`} role={kind === 'bad' ? 'alert' : 'status'}>
      {kind === 'busy' ? <span className="fr-spin" aria-hidden="true" /> : <i />}
      <span>{text.split('`').map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))}</span>
    </div>
  );
}

/** Where the sign-in step is: new to yoji (Connect with Convex), pairing with a device that's signed in, or a server you already have. */
type Way = 'start' | 'pair' | 'own';

/**
 * Signing in as a server's owner with its deploy key, as it goes: updating the server first when it runs an older yoji
 * than this app (main/deploySetup.ts signInAsOwner), then signing in.
 */
export function OwnerProgress({ name }: { name: string }): ReactElement {
  const t = useT();
  const [at, setAt] = useState<SetupStep>('claim');
  useEffect(() => bridge.onSetupStep(setAt), []);
  const updating = at === 'push' || at === 'secrets' || at === 'keys';
  const i = SETUP_STEPS.indexOf(at);
  return (
    <div className="fr-owner-run">
      <div className="fr-bar-track" role="progressbar" aria-valuemin={0} aria-valuemax={SETUP_STEPS.length} aria-valuenow={i}>
        <i style={{ width: `${((i + 0.5) / SETUP_STEPS.length) * 100}%` }} />
      </div>
      <Status kind="busy">{t(updating ? 'shell.fr.update.running' : 'shell.fr.owner.signingIn', { name })}</Status>
    </div>
  );
}

function Server({ initialWay, check, onCheck, onNext, onSignedIn, onPaired, back }: { initialWay?: Way; check: ServerCheck | null; onCheck: (c: ServerCheck | null) => void; onNext: () => void; onSignedIn: () => void; onPaired: () => void; back?: () => void }): ReactElement {
  const dev = (import.meta.env.DEV && (import.meta.env.VITE_CONVEX_URL as string | undefined)) || '';
  const [url, setUrl] = useState(() => (check?.ok ? check.url : dev));
  const [way, setWay] = useState<Way>(() => (check || dev ? 'own' : initialWay ?? 'start'));
  /** The page Other ways to sign in was opened from, which its Back returns to. */
  const [from, setFrom] = useState<Way>(() => (initialWay === 'own' ? 'pair' : initialWay ?? 'start'));
  const [failed, setFailed] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [settingUp, setSettingUp] = useState(false);
  const [owner, setOwner] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const t = useT();
  const own = way === 'own';
  const signedIn = async (at = url) => {
    onCheck(await bridge.checkServer(at));
    setConfig(await bridge.getConfig());
    onSignedIn();
  };
  // A deploy key for a deployment yoji is already on, from Connect with Convex or pasted, signs this computer in as its
  // owner (updating the server first when it's older than this app): no pairing code from another device needed.
  const signInAsOwner = async (at: string, found: string) => {
    setOwner(deploymentName(at));
    sessionStorage.setItem(SET_UP, '1');
    const why = await bridge.signInAsOwner({ url: at, key: found });
    setOwner(null);
    if (why === null) return signedIn(at);
    sessionStorage.removeItem(SET_UP);
    setWay('own');
    onCheck({ ok: false, error: why });
  };
  const use = async (found: { url: string; key?: string }, guessed = false) => {
    setUrl(found.url);
    setKey(found.key ?? null);
    setBusy(true);
    const c = await bridge.checkServer(found.url);
    setBusy(false);
    if (c.ok && found.key) return signInAsOwner(c.url, found.key);
    if (!c.ok && !c.noYoji) setWay('own');
    onCheck(!c.ok && !c.noYoji && guessed ? { ...c, error: `${c.error} ${t('shell.fr.server.paste.guessed', { url: found.url })}` } : c);
  };
  const submit = async () => {
    if (busy || !own || !url.trim()) return;
    if (check?.ok) return onNext();
    const pasted = readPastedServer(url);
    if (pasted.kind === 'problem') return onCheck({ ok: false, error: t(`shell.fr.server.paste.${pasted.problem}`) });
    if (pasted.kind === 'url') return use({ url: pasted.url }, pasted.guessed);
    setBusy(true);
    const found = await bridge.deploymentForKey(pasted.key);
    setBusy(false);
    if ('error' in found) return onCheck({ ok: false, error: found.error });
    await use({ url: found.url, key: pasted.key });
  };
  const open = (next: Way) => {
    setFrom(way);
    setWay(next);
    setFailed(false);
    setKey(null);
    onCheck(null);
  };
  if (way === 'pair')
    return (
      <Pair
        onPaired={onPaired}
        onOther={() => open('own')}
        onOlder={(c) => {
          onCheck(c);
          onNext();
        }}
        back={back}
      />
    );
  const setup = !busy && check && !check.ok && check.noYoji;
  const away = connecting || settingUp;
  const toFrom = () => {
    setWay(from === 'own' ? 'start' : from);
    setFailed(false);
    setKey(null);
    onCheck(null);
  };
  const newcomer = (start: () => void) => (
    <div className="fr-actions">
      <button type="button" className="btn pri" autoFocus onClick={start}>
        {t('shell.connect.go')}
      </button>
      <button type="button" className="btn" onClick={() => open('pair')}>
        {t('shell.fr.returning')}
      </button>
    </div>
  );
  return (
    <form
      className="fr-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {away ? null : <Head eyebrow={t('shell.fr.signIn')} title={t(own ? 'shell.fr.own.title' : 'shell.fr.start.title')} lead={t(own ? 'shell.fr.own.lead' : 'shell.fr.start.lead')} />}
      {check || busy || owner || (own && !failed) ? null : (
        <ConvexConnect
          idle={own ? undefined : newcomer}
          onConnected={(found) => void use(found)}
          onBusy={setConnecting}
          onError={() => {
            setFailed(true);
            setFrom('start');
            setWay('own');
          }}
        />
      )}
      {own && !settingUp && !owner ? (
        <label className="fr-field">
          <span>
            {t('shell.fr.server.field')}
            <button type="button" className="fr-link" aria-expanded={help} onClick={() => setHelp(!help)}>
              {t('shell.fr.server.how')}
            </button>
          </span>
          <input
            className={`set-in ${check && !check.ok && !(setup && key) ? 'bad' : ''}`}
            autoFocus
            type={url.includes('|') ? 'password' : 'text'}
            value={url}
            spellCheck={false}
            autoComplete="off"
            placeholder={t('shell.fr.server.placeholder')}
            onChange={(e) => {
              setUrl(e.target.value);
              setKey(null);
              onCheck(null);
            }}
          />
        </label>
      ) : null}
      {own && help && !setup && !check?.ok && !owner ? (
        <div className="fr-help">
          <ol className="fr-steps-list">
            <li>
              <span>{t('shell.fr.server.guide1')}</span>
              <a className="btn" href={DASHBOARD_SETTINGS} target="_blank" rel="noreferrer">
                {t('shell.fr.server.openConvex')}
              </a>
            </li>
            <li>{t('shell.fr.server.guide2')}</li>
            <li>{t('shell.setup.step2')}</li>
            <li>{t('shell.fr.server.guide4')}</li>
          </ol>
          <span>{t('shell.fr.server.urlInstead')}</span>
          <span>{t('shell.fr.server.selfHost')}</span>
        </div>
      ) : null}
      {settingUp ? null : owner ? <OwnerProgress name={owner} /> : busy ? <Status kind="busy">{t('shell.fr.server.checking')}</Status> : check?.ok ? <Status kind="ok">{t(check.outdated ? 'shell.fr.server.connectedOlder' : check.hasOwner ? 'shell.fr.server.connectedOwned' : 'shell.fr.server.connected', { host: new URL(check.url).host })}</Status> : setup && key ? null : check ? <Status kind="bad">{check.error}</Status> : null}
      {setup ? (
        <DeploySetup
          url={deploymentUrl(url)}
          initialKey={key ?? undefined}
          onStart={() => sessionStorage.setItem(SET_UP, '1')}
          onBusy={setSettingUp}
          onSignedIn={() => void signedIn()}
          onFound={(c) => {
            onCheck(c);
            onNext();
          }}
        />
      ) : null}
      <Foot back={away || owner ? undefined : own ? toFrom : back}>
        {setup || !own || owner ? null : (
          <>
            <button className="btn pri" type="submit" disabled={busy || !url.trim()}>
              {check?.ok ? t('shell.continue') : busy ? t('shell.checking') : t('shell.connect')}
            </button>
            {check?.ok || busy ? null : (
              <button type="button" className="btn" onClick={() => open('start')}>
                {t('shell.connect.go')}
              </button>
            )}
          </>
        )}
      </Foot>
    </form>
  );
}

/**
 * I already use yoji: pairing this computer with a device that's signed in. One sentence says where the code is
 * (Settings → Devices → Pair a device, on a computer or the phone), which also shows the server. The server is never
 * filled in from this computer's own settings: one that set up a server of its own (or kept one from an earlier install)
 * would pair against the wrong one. The server is checked first, so one on an older yoji than this app stops here with
 * what to do instead of signing in to functions it lacks. Other ways to sign in sits under it.
 */
function Pair({ onPaired, onOther, onOlder, back }: { onPaired: () => void; onOther: () => void; onOlder: (c: Extract<ServerCheck, { ok: true }>) => void; back?: () => void }): ReactElement {
  const [server, setServer] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [older, setOlder] = useState<Extract<ServerCheck, { ok: true }> | null>(null);
  const { wait, run } = useSignIn();
  const t = useT();
  const ready = !!server.trim() && !!code.trim();
  const submit = async () => {
    if (!ready || busy) return;
    const url = deploymentUrl(typedServer(server));
    if (deploymentUrlProblem(url)) return setError(t('shell.fr.pair.badServer'));
    setBusy(true);
    setError(null);
    setOlder(null);
    const c = await bridge.checkServer(url);
    if (!c.ok || c.outdated) {
      setBusy(false);
      return c.ok ? setOlder(c) : setError(c.error);
    }
    const why = await run(() => bridge.signIn({ url: c.url, code }));
    setBusy(false);
    if (why !== null) return setError(why || null);
    setConfig(await bridge.getConfig());
    onPaired();
  };
  const edit = (set: (v: string) => void) => (e: { target: { value: string } }) => {
    set(e.target.value);
    setError(null);
    setOlder(null);
  };
  if (wait) {
    return (
      <div className="fr-form">
        <ClaimWaiting wait={wait} />
      </div>
    );
  }
  return (
    <form
      className="fr-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Head eyebrow={t('shell.fr.signIn')} title={t('shell.fr.pair.title')} lead={t('shell.fr.pair.lead')} />
      <div className="fr-fields">
        <label className="fr-field">
          <span>{t('settings.pair.server')}</span>
          <input className="set-in" autoFocus value={server} spellCheck={false} autoComplete="off" autoCapitalize="none" placeholder={t('shell.fr.pair.serverPlaceholder')} onChange={edit(setServer)} />
        </label>
        <label className="fr-field">
          <span>{t('settings.pair.code')}</span>
          <input className={`set-in code ${error ? 'bad' : ''}`} value={code} spellCheck={false} autoCapitalize="characters" autoComplete="one-time-code" placeholder="XXXX-XXXX" onChange={edit(setCode)} />
        </label>
        {older ? <Status kind="bad">{t('shell.err.olderServer')}</Status> : error ? <Status kind="bad">{error}</Status> : null}
      </div>
      <Foot back={back}>
        {older ? (
          <button type="button" className="btn pri" autoFocus onClick={() => onOlder(older)}>
            {t('shell.fr.useKey')}
          </button>
        ) : (
          <button className="btn pri" type="submit" disabled={!ready || busy}>
            {busy ? t('settings.devices.signingIn') : t('settings.devices.signIn')}
          </button>
        )}
        <button type="button" className="btn" onClick={onOther}>
          {t('shell.fr.otherWays')}
        </button>
      </Foot>
    </form>
  );
}

/** Where setup lands when yoji set the server up and signed in itself: the account step, already done. */
function SetUpDone({ url, onNext, onOther }: { url: string; onNext: () => void; onOther: () => void }): ReactElement {
  const t = useT();
  return (
    <form
      className="fr-form"
      onSubmit={(e) => {
        e.preventDefault();
        onNext();
      }}
    >
      <Head eyebrow={t('shell.fr.yourAccount')} title={t('shell.fr.setUp.title')} lead={t('shell.fr.setUp.lead')} />
      <Status kind="ok">{t('shell.fr.setUp.on', { name: deploymentName(url) })}</Status>
      <Foot>
        <button className="btn pri" type="submit" autoFocus>
          {t('shell.continue')}
        </button>
      </Foot>
      <p className="fr-on">
        <button type="button" className="fr-inline" onClick={onOther}>
          {t('shell.fr.other')}
        </button>
      </p>
    </form>
  );
}

/** How a computer shows it's the owner of a server that has one: a pairing code from a signed-in device, or the deployment's deploy key. */
type Proof = 'code' | 'key';

/** The Convex dashboard's settings page for one deployment, where its deploy keys are made. */
export const dashboardFor = (name: string): string => `https://dashboard.convex.dev/d/${name}/settings`;

/**
 * The account step. On a new server it creates the owner account. On one that has an owner it signs this computer in,
 * with whichever proof the person has: a pairing code from a device that's signed in, or a deploy key for the deployment
 * (signInAsOwner, the key used once and never kept). A deploy key typed where the code goes counts too. A server on an
 * older yoji than this app takes only its deploy key, which updates it before signing in: a code would sign in to
 * functions it doesn't have.
 */
function Account({ server, onNext, back }: { server: Extract<ServerCheck, { ok: true }>; onNext: () => void; back?: () => void }): ReactElement {
  const older = server.outdated;
  const owned = server.hasOwner || older;
  const cloud = cloudName(server.url);
  const name = cloud ?? deploymentName(server.url);
  const [proof, setProof] = useState<Proof>(older ? 'key' : 'code');
  const [who, setWho] = useState('');
  const [code, setCode] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { wait, run } = useSignIn();
  const t = useT();
  const byKey = owned && (proof === 'key' || code.includes('|'));
  const ready = byKey ? !!(proof === 'key' ? key : code).trim() : !!code.trim() || (!owned && !server.claimNeedsCode);
  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    const why = byKey ? await bridge.signInAsOwner({ url: server.url, key: (proof === 'key' ? key : code).trim() }) : await run(() => bridge.signIn({ url: server.url, code, ...(owned || !who.trim() ? {} : { name: who }) }));
    setBusy(false);
    if (why !== null) return setError(why || null);
    setConfig(await bridge.getConfig());
    onNext();
  };
  const edit = (set: (v: string) => void) => (e: { target: { value: string } }) => {
    set(e.target.value);
    setError(null);
  };
  const pick = (next: Proof) => {
    setProof(next);
    setError(null);
  };
  if (wait) {
    return (
      <div className="fr-form">
        <ClaimWaiting wait={wait} />
      </div>
    );
  }
  return (
    <form
      className="fr-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Head eyebrow={t('shell.fr.yourAccount')} title={older ? t('shell.fr.update.title') : owned ? t('settings.devices.signIn') : t('settings.devices.create')} lead={older ? t(cloud ? 'shell.fr.update.lead' : 'shell.fr.update.leadSelf', { name }) : owned ? t('shell.fr.account.owned', { name }) : t('shell.fr.account.new')} />
      {owned && !older ? (
        <div className="seg fr-proof" role="radiogroup" aria-label={t('shell.fr.account.proof')}>
          {(['code', 'key'] as const).map((p) => (
            <button key={p} type="button" role="radio" aria-checked={proof === p} className={proof === p ? 'on' : ''} onClick={() => pick(p)}>
              {t(p === 'code' ? 'shell.fr.account.byCode' : 'shell.fr.account.byKey')}
            </button>
          ))}
        </div>
      ) : null}
      <div className="fr-fields">
        {owned ? null : (
          <label className="fr-field">
            <span>
              {t('settings.profile.name')}
              <em>{t('shell.optional')}</em>
            </span>
            <input className="set-in" autoFocus value={who} autoComplete="name" placeholder={t('settings.profile.yourName')} onChange={edit(setWho)} />
          </label>
        )}
        {owned && proof === 'key' ? (
          <>
            <div className="fr-help">
              {cloud ? (
                <ol className="fr-steps-list">
                  <li>
                    <span>{t('shell.fr.account.key1', { name })}</span>
                    <a className="btn" href={dashboardFor(name)} target="_blank" rel="noreferrer">
                      {t('shell.fr.server.openConvex')}
                    </a>
                  </li>
                  <li>{t('shell.fr.account.key2')}</li>
                  <li>{t('shell.fr.account.key3')}</li>
                </ol>
              ) : (
                <span>{t('shell.fr.account.keySelfHosted')}</span>
              )}
            </div>
            <label className="fr-field">
              <span>{t(cloud ? 'shell.fr.account.keyLabel' : 'shell.fr.account.adminKeyLabel')}</span>
              <input className={`set-in ${error ? 'bad' : ''}`} autoFocus type="password" value={key} spellCheck={false} autoComplete="off" onChange={edit(setKey)} />
            </label>
          </>
        ) : owned || server.claimNeedsCode ? (
          <label className="fr-field">
            <span>
              {t('settings.devices.code')}
              <em>{owned ? t('shell.fr.account.codeOwned') : t('shell.fr.account.claim')}</em>
            </span>
            <input className={`set-in code ${error ? 'bad' : ''}`} autoFocus={owned} type={code.includes('|') ? 'password' : 'text'} value={code} spellCheck={false} autoCapitalize="characters" autoComplete="one-time-code" placeholder={owned ? 'XXXX-XXXX' : t('shell.fr.account.claim')} onChange={edit(setCode)} />
          </label>
        ) : null}
        {busy && byKey ? <OwnerProgress name={name} /> : error ? <Status kind="bad">{error}</Status> : null}
      </div>
      {owned && proof === 'code' && !older ? (
        <p className="fr-note">
          {t('shell.fr.account.codeWhere', { name })} {t('shell.fr.account.noDevice')}{' '}
          <button type="button" className="fr-inline" onClick={() => pick('key')}>
            {t('shell.fr.account.useKey')}
          </button>
        </p>
      ) : null}
      <Foot back={busy ? undefined : back}>
        <button className="btn pri" type="submit" disabled={!ready || busy}>
          {busy ? (owned ? t('settings.devices.signingIn') : t('settings.devices.creating')) : older ? t('shell.fr.update.go') : owned ? t('settings.devices.signIn') : t('settings.devices.createAccount')}
        </button>
      </Foot>
    </form>
  );
}

function Connected({ label }: { label?: string }): ReactElement {
  const t = useT();
  return (
    <span className="fr-ok">
      <i />
      {label ?? t('settings.connection.connected')}
    </span>
  );
}

const DAY: { id: Provider; line: Key }[] = [
  { id: 'google', line: 'shell.fr.day.google' },
  { id: 'slack', line: 'shell.fr.day.slack' },
  { id: 'asana', line: 'shell.fr.day.asana' },
];

function YourDay({ back, onFinish }: { back?: () => void; onFinish: () => void }): ReactElement {
  const cfg = useConfig();
  const { providers, connections, ready, source } = useIntegrations();
  const [pending, setPending] = useState<Provider | null>(null);
  const [help, setHelp] = useState<Provider | null>(null);
  const [error, setError] = useState<{ id: Provider; text: string } | null>(null);
  const t = useT();
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setPending(null), 20000);
    return () => clearTimeout(timer);
  }, [pending]);
  const connect = (provider: Provider) => {
    if (!source) return;
    setPending(provider);
    setError(null);
    source.startConnect(provider).catch((e: unknown) => {
      setPending(null);
      setError({ id: provider, text: plainError(integrationError(e)) });
    });
  };
  const linked = connections.filter((c) => DAY.some((d) => d.id === c.provider));
  return (
    <div className="fr-form">
      <Head eyebrow={t('shell.fr.yourDay')} title={t('shell.fr.day.title')} lead={t('shell.fr.day.lead')} />
      <div className="fr-list">
        {DAY.map((d) => {
          const p = PROVIDERS.find((x) => x.id === d.id)!, mine = linked.find((c) => c.provider === d.id);
          const configured = providers.find((x) => x.provider === d.id)?.configured ?? false;
          return (
            <div key={d.id} className="fr-item">
              <div className="fr-ih">
                <span className="fr-tile">
                  <ProviderGlyph provider={d.id} size={20} />
                </span>
                <div className="st-rt">
                  <b>{p.name}</b>
                  <span>{!ready || configured || mine ? t(d.line) : t('shell.fr.day.needsSetup')}</span>
                </div>
                <div className="st-rc">
                  {mine ? (
                    <Connected label={mine.label} />
                  ) : !ready ? null : pending === d.id ? (
                    <span className="fr-ok">
                      <span className="fr-spin" aria-hidden="true" />
                      {t('shell.fr.day.browser')}
                    </span>
                  ) : configured ? (
                    <button type="button" className="btn" disabled={!source} onClick={() => connect(d.id)}>
                      {t('shell.connect')}
                    </button>
                  ) : (
                    <button type="button" className="btn ghost" aria-expanded={help === d.id} onClick={() => setHelp(help === d.id ? null : d.id)}>
                      {t('shell.fr.day.how')}
                    </button>
                  )}
                </div>
              </div>
              {error?.id === d.id ? (
                <div className="fr-ib err" role="alert">
                  {error.text}
                </div>
              ) : help === d.id && !configured && !mine ? (
                <div className="fr-ib note">
                  {rich(t('shell.fr.day.vars'), { vars: new Intl.ListFormat(locale(), { type: 'conjunction' }).formatToParts(p.vars).map((part, i) => (part.type === 'element' ? <code key={i}>{part.value}</code> : part.value)) })}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      {inElectron ? (
        <div className="fr-login">
          <span>{t('settings.launchAtLogin')}</span>
          <Switch on={cfg?.launchAtLogin ?? false} label={t('settings.launchAtLogin')} onChange={(launchAtLogin) => void bridge.saveConfig({ launchAtLogin }).then(setConfig)} />
        </div>
      ) : null}
      <Foot back={back}>
        <button type="button" className="btn pri" autoFocus onClick={onFinish}>
          {t('shell.fr.startUsing')}
        </button>
      </Foot>
    </div>
  );
}

/**
 * Get started, on Tasks after first run: add a task, plan a session, connect an agent. It goes for good once all three
 * are done or you dismiss it, and never shows on a Mac that didn't go through the flow (setupGate's showsChecklist).
 */
export function GettingStarted(): ReactElement | null {
  const cfg = useConfig(), m = useModel(), agents = useAgentConnections();
  const shown = showsChecklist(cfg);
  const t = useT();
  const items = [
    { label: t('shell.gs.addTask'), done: m.tasks.length > 0, hint: <kbd>N</kbd>, run: () => openQuick() },
    { label: t('shell.gs.plan'), done: m.sessions.length > 0, hint: <kbd>C</kbd>, run: () => goPage('cal') },
    { label: t('shell.gs.agent'), done: !!agents?.length, hint: <span className="k">{t('settings.title')}</span>, run: () => openSettings('agents') },
  ];
  const done = items.filter((i) => i.done).length;
  const all = !!agents && done === items.length;
  useEffect(() => {
    if (shown && all) void bridge.saveConfig({ welcome: 'done' }).then(setConfig);
  }, [shown, all]);
  if (!shown || !agents || all) return null;
  return (
    <div className="cl" role="group" aria-label={t('shell.gs.title')}>
      <div className="cl-h">
        {t('shell.gs.title')} <span className="n">{t('shell.fr.nOf', { n: done, total: items.length })}</span>
        <button
          type="button"
          className="ib"
          aria-label={t('shell.dismiss')}
          title={t('shell.dismiss')}
          onClick={() => {
            void bridge.saveConfig({ welcome: 'done' }).then(setConfig);
            toast(t('shell.gs.hidden'));
          }}
        >
          {I.x}
        </button>
      </div>
      {items.map((i) => (
        <button key={i.label} type="button" className={`cl-r ${i.done ? 'done' : ''}`} onClick={i.run}>
          <span className="c" />
          <span className="t">{i.label}</span>
          {i.hint}
        </button>
      ))}
    </div>
  );
}
