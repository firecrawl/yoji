// First run's answer to "That's a Convex deployment, but yoji isn't on it yet": yoji sets the deployment up itself
// from a deploy key the owner makes in the Convex dashboard (main/deploySetup.ts), and lands signed in. Below it, folded
// away, the command-line way for people building yoji from source, with a Check again that moves on once yoji is there.
// When the server step was given the deploy key itself, setup starts with it at once and skips the dashboard steps. While it
// runs, setup is a page of its own: a bar and a row a step, each checked off as it lands.
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { deploymentName } from '../../shared/accounts';
import type { ServerCheck } from '../../shared/bridge';
import { cloudName, dashboardUrl, SETUP_STEPS, type SetupStep } from '../../shared/deploySetup';
import { useT } from '../../shared/i18n/react';
import { Head, Status } from './FirstRun';
import { bridge } from './platform';

/** The commands the command-line way runs, in order. They stay in English: they're what you type. */
export const CLI_COMMANDS = ['git clone https://github.com/firecrawl/yoji.git', 'cd yoji', 'pnpm run setup'] as const;

function Command({ text }: { text: string }): ReactElement {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <pre>
      {text}
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard.writeText(text);
          setCopied(true);
        }}
      >
        {copied ? t('settings.copied') : t('shell.copy')}
      </button>
    </pre>
  );
}

export function DeploySetup({ url, initialKey, onStart, onBusy, onSignedIn, onFound }: { url: string; initialKey?: string; onStart: () => void; onBusy?: (busy: boolean) => void; onSignedIn: () => void; onFound: (check: ServerCheck) => void }): ReactElement {
  const t = useT();
  const cloud = cloudName(url);
  const name = cloud ?? deploymentName(url);
  const [key, setKey] = useState(initialKey ?? '');
  const [step, setStep] = useState<SetupStep | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cli, setCli] = useState(false);
  const [checking, setChecking] = useState(false);
  const [still, setStill] = useState(false);
  useEffect(() => bridge.onSetupStep(setStep), []);
  const busy = step !== null;
  useEffect(() => onBusy?.(busy), [busy]);
  const start = async () => {
    if (busy || !key.trim()) return;
    setError(null);
    setStep('push');
    onStart();
    const why = await bridge.setUpDeployment({ url, key });
    setStep(null);
    if (why !== null) return setError(why);
    setKey('');
    onSignedIn();
  };
  const checkAgain = async () => {
    setChecking(true);
    setStill(false);
    const c = await bridge.checkServer(url);
    setChecking(false);
    if (c.ok) return onFound(c);
    setStill(true);
  };
  const started = useRef(false);
  useEffect(() => {
    if (!initialKey || started.current) return;
    started.current = true;
    void start();
  }, []);
  const at = step ? SETUP_STEPS.indexOf(step) : -1;
  if (busy) {
    return (
      <div className="fr-setup fr-form">
        <Head eyebrow={t('shell.fr.yourServer')} title={t('shell.setup.page')} lead={`${t('shell.fr.server.found', { name })} ${t('shell.setup.eta')}`} />
        <div className="fr-bar-track" role="progressbar" aria-valuemin={0} aria-valuemax={SETUP_STEPS.length} aria-valuenow={at}>
          <i style={{ width: `${((at + 0.5) / SETUP_STEPS.length) * 100}%` }} />
        </div>
        <ul className="fr-progress" aria-live="polite">
          {SETUP_STEPS.map((s, i) => (
            <li key={s} className={i < at ? 'done' : i === at ? 'on' : ''}>
              {i === at ? <span className="fr-spin" aria-hidden="true" /> : <i />}
              {t(`shell.setup.step.${s}`, { name })}
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div className="fr-setup">
      <h2>{t('shell.setup.title')}</h2>
      {initialKey ? null : <p>{t(cloud ? 'shell.setup.lead' : 'shell.setup.leadSelf', { name })}</p>}
      {initialKey ? null : (
        <ol className="fr-steps-list">
          {cloud ? (
            <>
              <li>
                <span>{t('shell.setup.step1')}</span>
                <a className="btn" href={dashboardUrl(url)} target="_blank" rel="noreferrer">
                  {t('shell.setup.open')}
                </a>
              </li>
              <li>{t('shell.setup.step2')}</li>
              <li>{t('shell.setup.step3')}</li>
            </>
          ) : (
            <li>{t('shell.setup.selfHosted')}</li>
          )}
        </ol>
      )}
      {initialKey && !error ? null : (
        <label className="fr-field">
          <span>{t(cloud ? 'shell.setup.key' : 'shell.setup.adminKey')}</span>
          <input
            className={`set-in ${error ? 'bad' : ''}`}
            type="password"
            value={key}
            spellCheck={false}
            autoComplete="off"
            placeholder={cloud ? `dev:${cloud}|…` : 'name|…'}
            onChange={(e) => {
              setKey(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              e.stopPropagation();
              void start();
            }}
          />
        </label>
      )}
      {error ? (
        <Status kind="bad">{error}</Status>
      ) : cloud ? (
        <p className="fr-note">{t('shell.setup.note')}</p>
      ) : null}
      <div className="fr-setup-go">
        <button type="button" className="btn pri" disabled={!key.trim()} onClick={() => void start()}>
          {error ? t('shell.setup.retry') : t('shell.setup.go')}
        </button>
      </div>
      {initialKey ? null : (
        <button type="button" className="fr-link fr-cli-toggle" aria-expanded={cli} onClick={() => setCli(!cli)}>
          {t('shell.setup.cli')}
        </button>
      )}
      {cli ? (
        <div className="fr-help">
          <span>{t('shell.setup.cli.need')}</span>
          <Command text="corepack enable" />
          <span>{t(bridge.os === 'windows' ? 'shell.setup.cli.windows' : 'shell.setup.cli.sudo')}</span>
          <span>{t('shell.setup.cli.get')}</span>
          {CLI_COMMANDS.map((c) => (
            <Command key={c} text={c} />
          ))}
          <span>{t('shell.setup.cli.pick', { name })}</span>
          <span>{t('shell.setup.cli.start')}</span>
          <span>{t('shell.setup.cli.dev', { url })}</span>
          <span>{t('shell.setup.cli.claim')}</span>
          <div className="fr-setup-check">
            <button type="button" className="btn" disabled={checking} onClick={() => void checkAgain()}>
              {checking ? t('shell.checking') : t('shell.setup.cli.check')}
            </button>
            {still ? <span>{t('shell.setup.cli.still', { name })}</span> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
