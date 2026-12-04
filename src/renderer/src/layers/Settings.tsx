// Settings (⌘,): a page with its own section nav. Profile, Preferences, Notifications, Shortcuts, Devices (with the server), Tags (create, rename, recolor, reorder, delete), Agents, Integrations, Chats (the default chat model and model providers; the old Models section opens it), yoji Agent (instructions and skills) and Agent tools.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { type Theme } from '../../../shared/bridge';
import { defaultShortcut } from '../../../shared/quickShortcut';
import { createTag, deleteTag, moveTag, recolorTag, renameTag, showKeys, TAG_COLORS } from '../actions';
import { getConfig, setConfig, useConfig, useTheme } from '../config';
import { errorText, useModel } from '../data';
import { I } from '../icons';
import { bridge, inElectron, keyCap, pcKeys, shortcutKeys } from '../platform';
import { Switch } from './Switch';
import { setUI, toast, useUI, type SettingsSection } from '../store';
import { setSplitBeta, useSplitBeta } from '../splitBridge';
import { setTheme } from '../theme';
import { SettingsDevices } from './SettingsDevices';
import { SettingsProfile } from './SettingsProfile';
import { SettingsAgents } from './SettingsAgents';
import { SettingsIntegrations } from './SettingsIntegrations';
import { SettingsAgent } from './SettingsAgent';
import { SettingsChats } from './SettingsChats';
import { SettingsTools } from './SettingsTools';
import { GridIcon } from '../agentsUi';
import { locale, type Key } from '../../../shared/i18n';
import { useT } from '../../../shared/i18n/react';
import { capitalize, hourOpt, weekdayName, type TimeFormat } from '../../../shared/time';
import { LanguagePicker, Rich } from './SettingsLanguage';
import { setDefaultProject, setNotifySource, setTimeZone, useIntegrations, usePrefs } from '../integrationsData';
import { DEFAULT_PROJECT_PREF, newTaskProject } from '../../../shared/projects';
import { notifyOff, type NotifySource } from '../../../shared/notifySources';
import { TimeZonePicker } from '../TimeZonePicker';
import { ZONE_PREFS } from '../../../shared/timeZone';
import './Settings.css';
import { CANVAS, CANVAS_NAME } from '../../../shared/canvasAgent';

const CODE_KEYS: Record<string, string> = {
  Space: 'Space',
  Enter: 'Return',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Minus: '-',
  Equal: '=',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Backquote: '`',
};

/** An Electron accelerator for a key press, or null while only modifiers are down. */
/** On Windows and Linux the ⊞ Win or Super key is `Super` to Electron; `Command` would do nothing there. */
export function acceleratorFor(e: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>, pc = false): string | null {
  let key: string | undefined;
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (/^F\d{1,2}$/.test(e.code)) key = e.code;
  else key = CODE_KEYS[e.code];
  if (!key) return null;
  const mods = [e.metaKey && (pc ? 'Super' : 'Command'), e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean) as string[];
  if (!mods.length && !/^F\d/.test(key)) return null;
  return [...mods, key].join('+');
}

const trash = (
  <svg width="14" height="14" viewBox="0 0 14 14">
    <path d="M2.5 4h9M5.5 4V2.7h3V4M3.8 4l.5 7.3h5.4L10.2 4M5.8 6.2v3.2M8.2 6.2v3.2" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const grip = (
  <svg width="10" height="14" viewBox="0 0 10 14">
    {[3, 7, 11].map((y) => (
      <g key={y} fill="currentColor">
        <circle cx="3" cy={y} r="1" />
        <circle cx="7" cy={y} r="1" />
      </g>
    ))}
  </svg>
);

const plug = (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
    <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1.2" />
    <rect x="9" y="2.5" width="4.5" height="4.5" rx="1.2" />
    <rect x="2.5" y="9" width="4.5" height="4.5" rx="1.2" />
    <rect x="9" y="9" width="4.5" height="4.5" rx="1.2" />
  </svg>
);

const spark = (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 2.2 9.3 6.7 13.8 8 9.3 9.3 8 13.8 6.7 9.3 2.2 8 6.7 6.7Z" />
  </svg>
);

const wrench = (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M10.2 2.6a3.2 3.2 0 0 0-3.9 4.2L2.6 10.5a1.3 1.3 0 0 0 1.9 1.9l3.7-3.7a3.2 3.2 0 0 0 4.2-3.9l-2 2-1.8-.4-.4-1.8Z" />
  </svg>
);

const chat = (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 3.6c0-.6.5-1.1 1.1-1.1h6.8c.6 0 1.1.5 1.1 1.1v4.6c0 .6-.5 1.1-1.1 1.1H6.2L3.8 11.2V9.3h-.2c-.6 0-1.1-.5-1.1-1.1z" />
  </svg>
);

const laptop = (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2.5" y="3" width="9" height="6.2" rx="1.2" />
    <path d="M1.2 11.2h11.6" />
  </svg>
);

const bell = (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 11.2V7.4a4 4 0 0 1 8 0v3.8l1.1 1.3H2.9Z" />
    <path d="M6.6 13.6a1.5 1.5 0 0 0 2.8 0" />
  </svg>
);

const SECTIONS: { group: Key; items: { id: SettingsSection; label: Key; icon: ReactNode }[] }[] = [
  {
    group: 'settings.group.account',
    items: [
      { id: 'profile', label: 'settings.nav.profile', icon: I.user },
      { id: 'general', label: 'settings.nav.preferences', icon: I.sliders },
      { id: 'notifications', label: 'settings.notifications', icon: bell },
      { id: 'shortcuts', label: 'settings.nav.shortcuts', icon: I.keyb },
      { id: 'devices', label: 'settings.nav.devices', icon: laptop },
    ],
  },
  {
    group: 'settings.group.workspace',
    items: [
      { id: 'tags', label: 'settings.nav.tags', icon: I.hash },
      { id: 'agents', label: 'settings.nav.agents', icon: <GridIcon /> },
      { id: 'integrations', label: 'settings.nav.integrations', icon: plug },
      { id: 'chats', label: 'settings.nav.chats', icon: chat },
      { id: 'agent', label: 'settings.nav.agent', icon: spark },
      { id: 'tools', label: 'settings.nav.tools', icon: wrench },
    ],
  },
];

/** Settings is a tab in the main panel (one at most): its own section nav at the left of the tab's page. */
export function Settings(): ReactElement {
  const { settingsSection } = useUI();
  const t = useT();
  const current = settingsSection === 'models' ? 'chats' : settingsSection;
  const page: Record<Exclude<SettingsSection, 'models'>, ReactElement> = {
    profile: <SettingsProfile />,
    general: <General />,
    notifications: <Notifications />,
    shortcuts: <Shortcuts />,
    devices: <SettingsDevices />,
    tags: <Tags />,
    agents: <SettingsAgents />,
    integrations: <SettingsIntegrations />,
    chats: <SettingsChats />,
    agent: <SettingsAgent />,
    tools: <SettingsTools />,
  };
  return (
    <section className="view st" role="region" aria-label={t('settings.title')}>
      <aside className="st-side">
        <nav className="st-nav" aria-label={t('settings.sections')}>
          {SECTIONS.map((g) => (
            <div key={g.group} className="st-grp">
              <div className="st-grp-h">{t(g.group)}</div>
              {g.items.map((it) => (
                <button key={it.id} className={`st-ni ${current === it.id ? 'on' : ''}`} aria-current={current === it.id ? 'page' : undefined} onClick={() => setUI({ settingsSection: it.id })}>
                  {it.icon}
                  {t(it.label)}
                </button>
              ))}
            </div>
          ))}
        </nav>
      </aside>
      <div className="st-panel">
        <div className="st-scroll" key={current}>
          <div className="st-page">{page[current]}</div>
        </div>
      </div>
    </section>
  );
}

function Head({ title, desc, children }: { title: string; desc: string; children?: ReactNode }): ReactElement {
  return (
    <header className="st-ph">
      <div>
        <h1>{title}</h1>
        <p>{desc}</p>
      </div>
      {children}
    </header>
  );
}

function Row({ title, desc, children }: { title: string; desc?: string; children?: ReactNode }): ReactElement {
  return (
    <div className="st-row">
      <div className="st-rt">
        <b>{title}</b>
        {desc ? <span>{desc}</span> : null}
      </div>
      <div className="st-rc">{children}</div>
    </div>
  );
}

async function saveConfig(patch: Parameters<typeof bridge.saveConfig>[0]): Promise<ReturnType<typeof getConfig>> {
  try {
    const next = await bridge.saveConfig(patch);
    setConfig(next);
    return next;
  } catch (e) {
    toast(errorText(e), false, 'error');
    return getConfig();
  }
}

/** The next 9 AM on a later day, or this morning's when it's before 5. */
function tomorrowMorning(now = new Date()): number {
  const d = new Date(now);
  if (d.getHours() >= 5) d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return d.getTime();
}

const PAUSES: [Key, () => number][] = [
  ['settings.pause.30m', () => Date.now() + 30 * 60e3],
  ['settings.pause.1h', () => Date.now() + 60 * 60e3],
  ['settings.pause.2h', () => Date.now() + 120 * 60e3],
  ['settings.pause.tomorrow', () => tomorrowMorning()],
];

function PauseRow({ until, disabled }: { until: number; disabled: boolean }): ReactElement {
  const [now, setNow] = useState(Date.now());
  const t = useT();
  useEffect(() => {
    if (until <= now) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(until - now + 50, 60e3));
    return () => clearTimeout(timer);
  }, [until, now]);
  const on = until > now;
  const when = new Date(until);
  const label = when.toDateString() === new Date(now).toDateString() ? when.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit', ...hourOpt() }) : when.toLocaleString(locale(), { weekday: 'short', hour: 'numeric', minute: '2-digit', ...hourOpt() });
  return (
    <Row title={t('settings.pause')} desc={on ? t('settings.pause.pausedMac', { time: label }) : t('settings.pause.desc')}>
      {on ? (
        <button type="button" className="btn ghost" disabled={disabled} onClick={() => void saveConfig({ pausedUntil: 0 })}>
          {t('settings.pause.resume')}
        </button>
      ) : (
        <div className="seg" aria-label={t('settings.pause')}>
          {PAUSES.map(([text, at]) => (
            <button key={text} type="button" disabled={disabled} onClick={() => void saveConfig({ pausedUntil: at() })}>
              {t(text)}
            </button>
          ))}
        </div>
      )}
    </Row>
  );
}

const TIME_FORMATS: [TimeFormat, Key][] = [
  ['auto', 'settings.timeFormat.auto'],
  ['12', 'settings.timeFormat.12'],
  ['24', 'settings.timeFormat.24'],
];

const THEME_LABELS: [Theme, Key][] = [
  ['system', 'settings.theme.system'],
  ['light', 'settings.theme.light'],
  ['dark', 'settings.theme.dark'],
];

const SOURCES: [NotifySource, string | Key, Key][] = [
  ['slack', 'Slack', 'settings.notif.slack'],
  ['asana', 'Asana', 'settings.notif.asana'],
  [CANVAS, CANVAS_NAME, 'settings.notif.canvas'],
  ['sessions', 'settings.notif.sessions', 'settings.notif.sessions.desc'],
  ['chats', 'agents.panel.chats', 'settings.notif.chats'],
];

function Notifications(): ReactElement {
  const cfg = useConfig(), prefs = usePrefs(), { connections } = useIntegrations();
  const t = useT();
  const off = notifyOff(prefs);
  const own = (id: NotifySource) => id === 'sessions' || id === 'chats';
  const sources = SOURCES.filter(([id]) => own(id) || connections.some((c) => c.provider === id)).map(([id, title, desc]): [NotifySource, string, string] => [id, own(id) ? t(title as Key) : title, t(desc)]);
  return (
    <>
      <Head title={t('settings.notifications')} desc={t('settings.notif.desc')} />
      <h2 className="st-h2">{t(pcKeys ? 'settings.notif.herePc' : 'settings.notif.hereMac')}</h2>
      <div className="st-card">
        <Row title={t('settings.notif.show')} desc={t(pcKeys ? 'settings.notif.show.descPc' : 'settings.notif.show.descMac')}>
          <Switch on={!!(cfg?.notifications || cfg?.inboxNotifications)} label={t('settings.notif.show')} disabled={!inElectron} onChange={(on) => void saveConfig({ notifications: on, inboxNotifications: on })} />
        </Row>
        <PauseRow until={cfg?.pausedUntil ?? 0} disabled={!inElectron} />
      </div>
      {inElectron ? null : <p className="st-note">{t('settings.notif.browserNote')}</p>}
      {prefs ? (
        <>
          <h2 className="st-h2">{t('settings.notif.about')}</h2>
          <div className="st-card">
            {sources.map(([id, title, desc]) => (
              <Row key={id} title={title} desc={desc}>
                <Switch on={!off.has(id)} label={title} onChange={(on) => setNotifySource(off, id, on)} />
              </Row>
            ))}
          </div>
          <p className="st-note">{t('settings.notif.signIns')}</p>
        </>
      ) : null}
    </>
  );
}

function General(): ReactElement {
  const cfg = useConfig(), theme = useTheme(), { weekStart, timeFormat } = useUI(), splitBeta = useSplitBeta(), prefs = usePrefs(), m = useModel();
  const t = useT();
  return (
    <>
      <Head title={t('settings.nav.preferences')} desc={t(pcKeys ? 'settings.preferences.descPc' : 'settings.preferences.descMac')} />
      <h2 className="st-h2">{t('settings.appearance')}</h2>
      <div className="st-card">
        <Row title={t('settings.theme')} desc={t(pcKeys ? 'settings.theme.descPc' : 'settings.theme.descMac')}>
          <div className="seg" role="radiogroup" aria-label={t('settings.theme')}>
            {THEME_LABELS.map(([id, label]) => (
              <button key={id} type="button" role="radio" aria-checked={theme === id} className={theme === id ? 'on' : ''} onClick={() => void setTheme(id)}>
                {t(label)}
              </button>
            ))}
          </div>
        </Row>
      </div>
      <h2 className="st-h2">{t('settings.region')}</h2>
      <div className="st-card">
        <Row title={t('settings.language')} desc={t('settings.language.desc')}>
          <LanguagePicker />
        </Row>
        {prefs ? (
          <Row title={t('settings.timeZone')} desc={t('settings.timeZone.desc')}>
            <TimeZonePicker value={prefs[ZONE_PREFS.pinned] ?? ''} onChange={setTimeZone} />
          </Row>
        ) : null}
        <Row title={t('settings.timeFormat')} desc={t('settings.timeFormat.desc')}>
          <div className="seg" role="radiogroup" aria-label={t('settings.timeFormat')}>
            {TIME_FORMATS.map(([id, label]) => (
              <button key={id} type="button" role="radio" aria-checked={timeFormat === id} className={timeFormat === id ? 'on' : ''} onClick={() => setUI({ timeFormat: id })}>
                {t(label)}
              </button>
            ))}
          </div>
        </Row>
        <Row title={t('settings.weekStart')} desc={t('settings.weekStart.desc')}>
          <div className="seg" role="radiogroup" aria-label={t('settings.weekStart')}>
            {(['monday', 'sunday'] as const).map((id) => (
              <button key={id} type="button" role="radio" aria-checked={weekStart === id} className={weekStart === id ? 'on' : ''} onClick={() => setUI({ weekStart: id })}>
                {capitalize(weekdayName(new Date(2024, 0, id === 'monday' ? 1 : 7), 'long'))}
              </button>
            ))}
          </div>
        </Row>
      </div>
      <h2 className="st-h2">{t('settings.tasks')}</h2>
      <div className="st-card">
        <Row title={t('settings.defaultProject')} desc={t('settings.defaultProject.desc')}>
          <select className="dsel" aria-label={t('settings.defaultProject')} value={newTaskProject(m.projects, null, prefs?.[DEFAULT_PROJECT_PREF]) ?? ''} disabled={!prefs || !m.projects.length} onChange={(e) => setDefaultProject(e.target.value)}>
            {m.projects.map((p) => (
              <option key={p._id} value={p._id}>
                {p.name}
              </option>
            ))}
          </select>
        </Row>
      </div>
      <h2 className="st-h2">{t(pcKeys ? 'settings.desktopApp' : 'settings.macApp')}</h2>
      <div className="st-card">
        <Row title={t('settings.launchAtLogin')} desc={t('settings.launchAtLogin.desc')}>
          <Switch on={cfg?.launchAtLogin ?? false} label={t('settings.launchAtLogin')} disabled={!inElectron} onChange={(launchAtLogin) => void saveConfig({ launchAtLogin })} />
        </Row>
      </div>
      {inElectron ? null : <p className="st-note">{t('settings.browserNote')}</p>}
      <h2 className="st-h2">{t('settings.beta')}</h2>
      <div className="st-card">
        <Row title={t('settings.split')} desc={t('settings.split.desc')}>
          <Switch on={splitBeta} label={t('settings.split')} onChange={setSplitBeta} />
        </Row>
      </div>
    </>
  );
}

function Shortcuts(): ReactElement {
  const cfg = useConfig();
  const fallback = defaultShortcut(pcKeys);
  const shortcut = cfg?.shortcut || fallback;
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(cfg?.shortcutError ?? null);
  const t = useT();
  const apply = async (acc: string) => {
    const next = await saveConfig({ shortcut: acc });
    setError(next?.shortcutError ?? null);
  };
  return (
    <>
      <Head title={t('settings.nav.shortcuts')} desc={t('settings.shortcuts.desc')} />
      <div className="st-card">
        <Row title={t('settings.quickAdd')} desc={t('settings.quickAdd.desc')}>
          {shortcut !== fallback ? (
            <button className="btn ghost" onClick={() => void apply(fallback)}>
              {t('settings.quickAdd.reset')}
            </button>
          ) : null}
          <button
            className={`st-key ${recording ? 'rec' : ''}`}
            aria-label={t('settings.quickAdd.label')}
            disabled={!inElectron}
            onClick={() => setRecording(true)}
            onBlur={() => setRecording(false)}
            onKeyDown={(e) => {
              if (!recording) return;
              e.preventDefault();
              e.stopPropagation();
              if (e.key === 'Escape') return setRecording(false);
              const acc = acceleratorFor(e, pcKeys);
              if (!acc) return;
              setRecording(false);
              void apply(acc);
            }}
          >
            {recording ? <span>{t('settings.quickAdd.press')}</span> : shortcutKeys(shortcut).map((k, i) => <kbd key={i}>{k}</kbd>)}
          </button>
        </Row>
        {error ? <div className="st-err">{error}</div> : null}
        <Row title={t('settings.keys')} desc={t('settings.keys.desc')}>
          <button className="btn" onClick={showKeys}>
            {t('settings.keys.view')}
          </button>
        </Row>
      </div>
      {bridge.wayland ? (
        <p className="st-note">
          <Rich text={t('settings.shortcuts.wayland')} parts={{ command: <code>yoji --quick-add</code> }} />
        </p>
      ) : null}
      {inElectron ? null : <p className="st-note">{t('settings.shortcuts.browserNote')}</p>}
    </>
  );
}

/** A text field that commits on Enter or blur and cancels on Escape. `onCommit` returns an error to show, or null when done. */
function NameField({ initial, placeholder, label, onCommit, onCancel }: { initial: string; placeholder: string; label: string; onCommit: (v: string) => Promise<string | null>; onCancel: () => void }): ReactElement {
  const ref = useRef<HTMLInputElement>(null);
  const state = useRef<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const submit = async (v: string, blurred: boolean) => {
    if (state.current !== 'idle') return;
    state.current = 'busy';
    const err = await onCommit(v);
    if (!err) {
      state.current = 'done';
      return;
    }
    if (!blurred) {
      state.current = 'idle';
      return setError(err);
    }
    state.current = 'done';
    toast(err, false, 'error');
    onCancel();
  };
  return (
    <div className="st-nf">
      <input
        ref={ref}
        className={`st-in ${error ? 'bad' : ''}`}
        defaultValue={initial}
        placeholder={placeholder}
        aria-label={label}
        aria-invalid={!!error}
        spellCheck={false}
        maxLength={48}
        onChange={() => error && setError(null)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') void submit(e.currentTarget.value, false);
          if (e.key === 'Escape' && state.current === 'idle') {
            state.current = 'done';
            onCancel();
          }
        }}
        onBlur={(e) => void submit(e.currentTarget.value, true)}
      />
      {error ? <span className="st-nf-err">{error}</span> : null}
    </div>
  );
}

function ColorPop({ anchor, current, onPick, onClose }: { anchor: DOMRect; current: string; onPick: (c: string) => void; onClose: () => void }): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const t = useT();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const below = anchor.bottom + 6 + height <= window.innerHeight - 8;
    setPos({ left: Math.max(8, Math.min(anchor.left - 6, window.innerWidth - width - 8)), top: below ? anchor.bottom + 6 : anchor.top - 6 - height });
    el.focus();
  }, [anchor]);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [onClose]);
  return (
    <div
      ref={ref}
      className="st-pop"
      role="listbox"
      aria-label={t('settings.tags.color')}
      tabIndex={-1}
      style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      {TAG_COLORS.map((c, i) => (
        <button key={c} role="option" aria-selected={c === current} aria-label={t('settings.tags.colorN', { n: i + 1 })} className={`st-swatch ${c === current ? 'on' : ''}`} style={{ ['--c' as string]: c }} onClick={() => onPick(c)} />
      ))}
    </div>
  );
}

function ConfirmDelete({ name, tasks, sessions, onConfirm, onCancel }: { name: string; tasks: number; sessions: number; onConfirm: () => void; onCancel: () => void }): ReactElement {
  const ok = useRef<HTMLButtonElement>(null);
  const t = useT();
  useEffect(() => {
    ok.current?.focus();
  }, []);
  const uses = tasks && sessions ? t('settings.tags.removeBoth', { tasks: t('settings.tags.nTasks', { count: tasks }), sessions: t('settings.tags.nSessions', { count: sessions }) }) : tasks ? t('settings.tags.removeTasks', { count: tasks }) : sessions ? t('settings.tags.removeSessions', { count: sessions }) : t('settings.tags.unused');
  return (
    <div
      className="st-confirm"
      onPointerDown={(e) => e.target === e.currentTarget && onCancel()}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }}
    >
      <div className="st-dialog" role="alertdialog" aria-label={t('settings.tags.deleteLabel', { name })}>
        <h2>{t('settings.tags.deleteTitle', { name })}</h2>
        <p>
          {uses} {t('settings.tags.undoKey', { key: keyCap('⌘Z') })}
        </p>
        <div className="st-dialog-f">
          <button className="btn ghost" onClick={onCancel}>
            {t('settings.cancel')}
          </button>
          <button ref={ok} className="btn st-danger" onClick={onConfirm}>
            {t('settings.delete')}
          </button>
        </div>
      </div>
    </div>
  );
}

function Tags(): ReactElement {
  const m = useModel();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [picking, setPicking] = useState<{ id: string; rect: DOMRect } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null);
  const t = useT();
  const counts = new Map<string, number>();
  for (const task of m.tasks) for (const g of task.tags) counts.set(g, (counts.get(g) ?? 0) + 1);
  const picked = m.tags.find((g) => g._id === picking?.id);
  const doomed = m.tags.find((g) => g._id === deleting);

  const finishDrag = () => {
    setDrag(null);
    setDrop(null);
  };
  const dropOn = () => {
    if (!drag || !drop) return finishDrag();
    const rest = m.tags.filter((g) => g._id !== drag);
    const before = rest[rest.findIndex((g) => g._id === drop.id) + (drop.after ? 1 : 0)]?._id ?? null;
    const was = m.tags[m.tags.findIndex((g) => g._id === drag) + 1]?._id ?? null;
    finishDrag();
    if (before !== was) void moveTag(drag, before);
  };

  return (
    <>
      <Head title={t('settings.nav.tags')} desc={t('settings.tags.desc')}>
        <button className="btn" onClick={() => setAdding(true)}>
          {I.plus}
          {t('settings.tags.new')}
        </button>
      </Head>
      <div className="st-card st-tags" onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDrop(null)}>
        <div className="st-th">
          <span>{t('settings.tags.name')}</span>
          <span>{t('settings.tags.tasks')}</span>
        </div>
        {m.tags.map((g) => (
          <div
            key={g._id}
            className={`st-tr ${drag === g._id ? 'drag' : ''} ${drop?.id === g._id ? (drop.after ? 'drop-after' : 'drop-before') : ''}`}
            draggable={editing !== g._id}
            onDragStart={(e) => {
              e.dataTransfer.setData('text/yoji-tag', g._id);
              e.dataTransfer.effectAllowed = 'move';
              setDrag(g._id);
            }}
            onDragOver={(e) => {
              if (!drag) return;
              e.preventDefault();
              const r = e.currentTarget.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
              if (drop?.id !== g._id || drop.after !== after) setDrop({ id: g._id, after });
            }}
            onDrop={(e) => {
              e.preventDefault();
              dropOn();
            }}
            onDragEnd={finishDrag}
          >
            <button
              className="st-grip"
              aria-label={t('settings.tags.reorder', { name: g.name })}
              onKeyDown={(e) => {
                if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
                e.preventDefault();
                const i = m.tags.findIndex((x) => x._id === g._id);
                if (e.key === 'ArrowUp' && i > 0) void moveTag(g._id, m.tags[i - 1]._id);
                if (e.key === 'ArrowDown' && i < m.tags.length - 1) void moveTag(g._id, m.tags[i + 2]?._id ?? null);
              }}
            >
              {grip}
            </button>
            <button
              className="st-dot"
              aria-label={t('settings.tags.colorOf', { name: g.name })}
              aria-haspopup="listbox"
              style={{ ['--c' as string]: g.color }}
              onClick={(e) => setPicking(picking?.id === g._id ? null : { id: g._id, rect: e.currentTarget.getBoundingClientRect() })}
            />
            {editing === g._id ? (
              <NameField
                initial={g.name}
                placeholder={t('settings.tags.placeholder')}
                label={t('settings.tags.renameName', { name: g.name })}
                onCancel={() => setEditing(null)}
                onCommit={async (v) => {
                  if (!v.trim()) {
                    setEditing(null);
                    return null;
                  }
                  const r = await renameTag(g._id, v);
                  if (!r.error) setEditing(null);
                  return r.error;
                }}
              />
            ) : (
              <span
                className="st-name"
                tabIndex={0}
                title={t('settings.tags.renameHint')}
                onDoubleClick={() => setEditing(g._id)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  setEditing(g._id);
                }}
              >
                {g.name}
              </span>
            )}
            <span className="st-count">{counts.get(g.name) ?? 0}</span>
            <span className="st-acts">
              <button className="ib" title={t('settings.rename')} aria-label={t('settings.tags.renameName', { name: g.name })} onClick={() => setEditing(g._id)}>
                {I.pencil}
              </button>
              <button className="ib" title={t('settings.delete')} aria-label={t('settings.tags.deleteName', { name: g.name })} onClick={() => setDeleting(g._id)}>
                {trash}
              </button>
            </span>
          </div>
        ))}
        {adding ? (
          <div className="st-tr adding">
            <span className="st-grip off" />
            <span className="st-dot off" style={{ ['--c' as string]: TAG_COLORS[m.tags.length % TAG_COLORS.length] }} />
            <NameField
              initial=""
              placeholder={t('settings.tags.placeholder')}
              label={t('settings.tags.newName')}
              onCancel={() => setAdding(false)}
              onCommit={async (v) => {
                if (!v.trim()) {
                  setAdding(false);
                  return null;
                }
                const r = await createTag(v);
                if (!r.error) setAdding(false);
                return r.error;
              }}
            />
          </div>
        ) : null}
        {!m.tags.length && !adding ? <div className="st-empty">{t('settings.tags.empty')}</div> : null}
      </div>
      {picking && picked ? (
        <ColorPop
          anchor={picking.rect}
          current={picked.color}
          onClose={() => setPicking(null)}
          onPick={(c) => {
            setPicking(null);
            if (c !== picked.color) void recolorTag(picked._id, c);
          }}
        />
      ) : null}
      {doomed ? (
        <ConfirmDelete
          name={doomed.name}
          tasks={counts.get(doomed.name) ?? 0}
          sessions={m.sessions.filter((s) => s.tag === doomed.name).length}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            setDeleting(null);
            void deleteTag(doomed._id);
          }}
        />
      ) : null}
    </>
  );
}
