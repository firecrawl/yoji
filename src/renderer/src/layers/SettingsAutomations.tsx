// Settings › Automations: your Capy automations (src/shared/automations.ts). Planned routines come first, each with the
// automation that runs it or "Not set up yet", then the scheduled ones and the ones events start. A row shows the
// schedule in plain words in your time zone, how the last run went, when the next one is, Run now and an on/off switch;
// both change Capy at once and come back with an error when Capy refuses. J and K (or the arrows) move a soft fill
// through the rows as in Inbox; Space, R and O act on the row under the pointer, else the one moved to: Space turns it on
// or off, R runs it now and O (or Enter) opens its last run in Capy. The list reads Capy only while this section is open.
// The layout follows the section's own width, so a split pane lays itself out for its half.
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { automationRows, groupAutomations, lastWords, nextLine, runAutomationNow, runFailed, scheduleWords, setAutomationEnabled, shown, useAutomations, refreshAutomations, type Automation, type RoutinePlan } from '../../../shared/automations';
import { useHomeZone, type IntegrationsSource } from '../../../shared/integrations';
import { captainUrl } from '../../../shared/captains';
import { useT } from '../../../shared/i18n/react';
import { t as tr } from '../../../shared/i18n';
import { openExternal, useIntegrationsSource } from '../integrationsData';
import { useNow } from '../agentsUi';
import { layerOpen, setUI, toast, usePaneLive } from '../store';
import { I } from '../icons';
import '../InFlight.css';
import './SettingsAutomations.css';

const NOT_CONNECTED = /Capy isn’t connected/;

/** The thread to open for an automation: its last run's, else its standing thread. */
const threadOf = (a: Automation): string | undefined => a.lastRun?.threadId ?? a.threadId;

function toggle(source: IntegrationsSource | null, a: Automation): void {
  const on = !a.enabled;
  setAutomationEnabled(source?.scope ?? '', source, a.id, on).then(
    () => toast(tr(on ? 'auto.toast.on' : 'auto.toast.off', { name: a.name })),
    (e: Error) => toast(tr('auto.toast.failed', { name: a.name, error: e.message }), false, 'error'),
  );
}

function runNow(source: IntegrationsSource | null, a: Automation): void {
  runAutomationNow(source?.scope ?? '', source, a.id).then(
    () => toast(tr('auto.toast.started', { name: a.name })),
    (e: Error) => toast(tr('auto.toast.runFailed', { name: a.name, error: e.message }), false, 'error'),
  );
}

function openRun(a: Automation): void {
  const id = threadOf(a);
  if (id) openExternal(captainUrl(id));
}

export function SettingsAutomations(): ReactElement {
  const t = useT(), source = useIntegrationsSource(), live = usePaneLive(), now = useNow(30_000);
  const zone = useHomeZone(source);
  const state = useAutomations(source?.scope ?? null, source);
  const items = useMemo(() => shown(state.list?.items ?? [], state.pending), [state.list, state.pending]);
  const groups = useMemo(() => groupAutomations(items), [items]);
  const rows = useMemo(() => automationRows(groups), [groups]);
  const [sel, setSel] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const on = items.filter((a) => a.enabled).length;

  useEffect(() => {
    if (!live) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || layerOpen()) return;
      if ((e.target as Element | null)?.closest?.('input,textarea,select,[contenteditable],[role="dialog"]')) return;
      const control = (e.target as Element | null)?.closest?.('button,a');
      if ((e.key === 'Enter' || e.key === ' ') && control && !control.matches('.st-ni.on,[role="tab"][aria-selected="true"]')) return;
      const hovered = [...document.querySelectorAll<HTMLElement>('[data-auto]:hover')].at(-1)?.dataset.auto;
      const target = rows.find((a) => a.id === (hovered ?? sel));
      const step = (d: 1 | -1) => {
        if (!rows.length) return;
        const at = rows.findIndex((a) => a.id === sel);
        const next = rows[at < 0 ? (d > 0 ? 0 : rows.length - 1) : Math.min(rows.length - 1, Math.max(0, at + d))]!;
        setSel(next.id);
        listRef.current?.querySelector<HTMLElement>(`[data-auto="${CSS.escape(next.id)}"]`)?.scrollIntoView({ block: 'nearest' });
      };
      const byKey: Record<string, () => void> = { j: () => step(1), ArrowDown: () => step(1), k: () => step(-1), ArrowUp: () => step(-1) };
      if (target) Object.assign(byKey, { ' ': () => toggle(source, target), r: () => runNow(source, target), o: () => openRun(target), Enter: () => openRun(target) });
      const f = byKey[e.key];
      if (!f) return;
      e.preventDefault();
      if (!e.repeat || /^(j|k|Arrow)/.test(e.key)) f();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  });

  const row = (a: Automation) => <Row key={a.id} a={a} zone={zone} now={now} on={a.id === sel} source={source} pending={state.pending[a.id]} onPick={() => setSel(a.id)} />;
  const notConnected = !!state.error && NOT_CONNECTED.test(state.error);
  const empty = !!state.list && !rows.length && !groups.routines.length;

  return (
    <>
      <header className="st-ph auto-ph">
        <h1>
          {t('auto.title')}
          {state.list && items.length ? <span className="auto-n">{t('auto.count', { count: on })}</span> : null}
        </h1>
        {source && !notConnected ? (
          <button type="button" className={`btn icon ghost auto-refresh${state.loading ? ' spin' : ''}`} title={t('auto.refresh')} aria-label={t('auto.refresh')} onClick={() => void refreshAutomations(source.scope, source)}>{refreshIcon}</button>
        ) : null}
      </header>
      <div className="auto" ref={listRef}>
        {notConnected ? (
          <div className="auto-state"><p>{t('auto.notConnected')}</p><button type="button" className="btn" onClick={() => setUI({ settingsSection: 'agents' })}>{t('auto.openAgents')}</button></div>
        ) : state.error && !state.list ? (
          <div className="auto-state" role="alert"><p>{t('auto.error', { error: state.error })}</p><button type="button" className="btn" onClick={() => void refreshAutomations(source?.scope ?? '', source)}>{t('auto.retry')}</button></div>
        ) : !state.list ? (
          <div className="auto-state" aria-busy="true"><p>{t('auto.loading')}</p></div>
        ) : (
          <>
            {state.error ? <div className="auto-stale" role="status"><i />{t('auto.error', { error: state.error })}</div> : null}
            {groups.routines.length ? (
              <Group name={t('auto.routines')} count={groups.routines.filter((r) => r.automation?.enabled).length} total={groups.routines.length}>
                {groups.routines.map((r) => (r.automation ? row(r.automation) : <Planned key={r.plan.name} plan={r.plan} />))}
              </Group>
            ) : null}
            {groups.scheduled.length ? <Group name={t('auto.scheduled')} count={groups.scheduled.filter((a) => a.enabled).length} total={groups.scheduled.length}>{groups.scheduled.map(row)}</Group> : null}
            {groups.events.length ? <Group name={t('auto.events')} count={groups.events.filter((a) => a.enabled).length} total={groups.events.length}>{groups.events.map(row)}</Group> : null}
            {empty ? <div className="auto-state"><p>{t('auto.empty')}</p><p className="auto-dim">{t('auto.emptySub')}</p></div> : null}
            {rows.length ? <p className="auto-foot">{state.list.mine ? null : <>{t('auto.allVisible')}<br /></>}{t('auto.keys')}</p> : null}
          </>
        )}
      </div>
    </>
  );
}

function Group({ name, count, total, children }: { name: string; count: number; total: number; children: ReactElement[] }): ReactElement {
  return (
    <section className="auto-group" aria-label={name}>
      <div className="flight-gh auto-gh"><span className="flight-gname">{name}</span><span className="flight-gn">{count === total ? total : `${count}/${total}`}</span></div>
      {children}
    </section>
  );
}

function Row({ a, zone, now, on, source, pending, onPick }: { a: Automation; zone: string; now: number; on: boolean; source: IntegrationsSource | null; pending?: { enabled?: boolean; running?: boolean }; onPick: () => void }): ReactElement {
  const t = useT();
  const when = scheduleWords(a, zone, now), next = nextLine(a, zone, now), last = lastWords(a.lastRun, now), failed = runFailed(a.lastRun);
  const thread = threadOf(a);
  const raw = a.schedules.map((s) => `${s.cron} · ${s.timezone}`).join('\n');
  return (
    <div className={`auto-row${on ? ' on' : ''}${a.enabled ? '' : ' off'}`} data-auto={a.id} onClick={onPick}>
      <span className="auto-ic" aria-hidden="true">{a.schedules.length ? loopIcon : boltIcon}</span>
      <span className="auto-tx">
        <span className="auto-name">{a.name}</span>
        <span className="auto-sub">
          <span title={raw || undefined}>{when}</span>
          <span className="auto-dot">·</span>
          <button type="button" className={`auto-last${failed ? ' bad' : ''}`} disabled={!thread} title={a.lastRun?.failure ?? (thread ? t('auto.openRun') : undefined)} onClick={(e) => (e.stopPropagation(), openRun(a))}>
            {failed ? <i aria-hidden="true" /> : null}{last}
          </button>
        </span>
        <span className="auto-next-in">{next}</span>
      </span>
      <span className={`auto-next${a.enabled ? '' : ' quiet'}`}>{next}</span>
      <button type="button" className="auto-run" disabled={!!pending?.running} title={`${t('auto.runNow')}  R`} aria-label={`${t('auto.runNow')}: ${a.name}`} onClick={(e) => (e.stopPropagation(), runNow(source, a))}>
        <span className="auto-run-ic" aria-hidden="true">{playIcon}</span><span className="auto-run-t">{pending?.running ? t('auto.starting') : t('auto.runNow')}</span>
      </button>
      <button type="button" role="switch" className="auto-sw" aria-checked={a.enabled} aria-label={t('auto.toggle', { name: a.name })} title={`${t('auto.toggle', { name: a.name })}  Space`} onClick={(e) => (e.stopPropagation(), toggle(source, a))} />
    </div>
  );
}

/** A planned routine no automation carries yet: its schedule, and controls that can't do anything until it's set up. */
function Planned({ plan }: { plan: RoutinePlan }): ReactElement {
  const t = useT();
  return (
    <div className="auto-row planned" title={t('auto.notSetUpTip')}>
      <span className="auto-ic" aria-hidden="true">{loopIcon}</span>
      <span className="auto-tx">
        <span className="auto-name">{plan.name}</span>
        <span className="auto-sub"><span>{plan.schedule}</span></span>
        <span className="auto-next-in">{t('auto.notSetUp')}</span>
      </span>
      <span className="auto-next quiet">{t('auto.notSetUp')}</span>
      <button type="button" className="auto-run" disabled aria-label={`${t('auto.runNow')}: ${plan.name}`}><span className="auto-run-ic" aria-hidden="true">{playIcon}</span><span className="auto-run-t">{t('auto.runNow')}</span></button>
      <button type="button" role="switch" className="auto-sw" aria-checked={false} disabled aria-label={t('auto.toggle', { name: plan.name })} />
    </div>
  );
}

const loopIcon = I.automations;

const boltIcon = (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <path d="M7.8 1.8 3.4 8h3.4l-.6 4.2L10.6 6H7.2z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
  </svg>
);

const playIcon = (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M3 1.8v6.4L8.2 5z" fill="currentColor" /></svg>
);

const refreshIcon = (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <path d="M11.4 7a4.4 4.4 0 1 1-1.3-3.1" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    <path d="M10.6 1.8v2.4H8.2" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

