// Connect with Convex, first run's one-click way to a server (src/main/convexConnect.ts does the work): what it does, as two
// rows, and the button, then a page for what it's waiting on (the browser login with its code, Convex's terms, the team, the
// project), with Cancel in the footer throughout. It answers a deployment to the server step, or an error, which opens the
// paste-a-key way beside it. `children` go beside the button; `idle` draws the page before it starts instead, around the
// button it's given (the sign-in step's two ways in).
import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import type { ConnectStep } from '../../shared/bridge';
import { useT } from '../../shared/i18n/react';
import { Foot, Head, Status } from './FirstRun';
import { bridge } from './platform';

const GLOBE = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
  </svg>
);
const BOX = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" />
    <path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" />
  </svg>
);

export function ConvexConnect({ onConnected, onError, onBusy, idle, children }: { onConnected: (found: { url: string; key?: string }) => void; onError: () => void; onBusy: (busy: boolean) => void; idle?: (start: () => void) => ReactNode; children?: ReactNode }): ReactElement {
  const t = useT();
  const [running, setRunning] = useState(false);
  const [step, setStep] = useState<ConnectStep | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [team, setTeam] = useState('');
  useEffect(() => bridge.onConnectStep(setStep), []);
  useEffect(() => () => void bridge.cancelConnect(), []);
  useEffect(() => {
    if (step?.phase === 'team') setTeam(step.teams[0]?.slug ?? '');
  }, [step]);
  const start = async () => {
    setRunning(true);
    onBusy(true);
    setError(null);
    setStep(null);
    const r = await bridge.connectConvex();
    setRunning(false);
    onBusy(false);
    setStep(null);
    if ('cancelled' in r) return;
    if ('error' in r) {
      setError(r.error);
      return onError();
    }
    onConnected(r);
  };
  if (!running && idle && !error) return <>{idle(() => void start())}</>;
  if (!running) {
    return (
      <>
        {error ? (
          <Status kind="bad">{error}</Status>
        ) : (
          <div className="fr-list">
            {[
              [GLOBE, 'shell.connect.row1', 'shell.connect.row1.note'],
              [BOX, 'shell.connect.row2', 'shell.connect.row2.note'],
            ].map(([icon, title, note]) => (
              <div key={title as string} className="fr-ih">
                <span className="fr-tile">{icon}</span>
                <div className="st-rt">
                  <b>{t(title as 'shell.connect.row1')}</b>
                  <span>{t(note as 'shell.connect.row1.note')}</span>
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="fr-actions">
          <button type="button" className="btn pri" autoFocus onClick={() => void start()}>
            {error ? t('shell.setup.retry') : t('shell.connect.go')}
          </button>
          {children}
        </div>
      </>
    );
  }
  const cancel = () => void bridge.cancelConnect();
  const head = (title: string, lead?: string) => <Head eyebrow={t('shell.fr.signIn')} title={title} lead={lead} />;
  return (
    <div className="fr-form" aria-live="polite">
      {step?.phase === 'browser' ? (
        <>
          {head(t('shell.connect.finish'), t('shell.connect.finish.lead'))}
          <div className="fr-code">
            <div>
              <span>{t('shell.connect.shows')}</span>
              <b>{step.code}</b>
            </div>
            <span className="fr-ok">
              <span className="fr-spin" aria-hidden="true" />
              {t('shell.connect.waiting')}
            </span>
          </div>
          <Foot back={cancel} backLabel={t('settings.cancel')}>
            <a className="btn" href={step.url} target="_blank" rel="noreferrer">
              {t('shell.connect.reopen')}
            </a>
          </Foot>
        </>
      ) : step?.phase === 'terms' ? (
        <>
          {head(t('shell.fr.server.title'), t('shell.connect.terms'))}
          <ul className="fr-connect-terms">
            {step.terms.map((term) => (
              <li key={term}>{term}</li>
            ))}
          </ul>
          <Foot back={cancel} backLabel={t('settings.cancel')}>
            <button type="button" className="btn pri" autoFocus onClick={() => void bridge.answerConnect({ accept: true })}>
              {t('shell.connect.accept')}
            </button>
          </Foot>
        </>
      ) : step?.phase === 'team' ? (
        <>
          {head(t('shell.fr.server.title'), t('shell.connect.team'))}
          <div className="fr-connect-teams" role="radiogroup">
            {step.teams.map((x) => (
              <label key={x.slug}>
                <input type="radio" name="convex-team" checked={team === x.slug} onChange={() => setTeam(x.slug)} />
                {x.name}
              </label>
            ))}
          </div>
          <Foot back={cancel} backLabel={t('settings.cancel')}>
            <button type="button" className="btn pri" disabled={!team} onClick={() => void bridge.answerConnect({ team })}>
              {t('shell.continue')}
            </button>
          </Foot>
        </>
      ) : (
        <>
          {head(t('shell.fr.server.title'))}
          <Status kind="busy">{step?.phase === 'project' ? t('shell.connect.project', { team: step.team }) : t('shell.connect.opening')}</Status>
          <Foot back={step?.phase === 'project' ? undefined : cancel} backLabel={t('settings.cancel')} />
        </>
      )}
    </div>
  );
}
