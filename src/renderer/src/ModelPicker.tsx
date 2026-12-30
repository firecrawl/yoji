// The agents panel's model picker: a quiet pill that names the model a chat or agent runs on and its
// effort, and opens Capy's catalog grouped by company, one row per model (older generations fold away) with the check on
// the model in effect, search, the route a model runs on as a muted hint, and that model's efforts and modes
// underneath. The catalog is Capy's own (GET /v1/models); Capy picks the route itself, in its connection order, so the
// picker only shows it. Nothing here says "default": a level with no pick shows the model and effort it resolves to.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { choiceLabel, choiceTail, effortLabel, effortShort, foldedCount, modeLabel, pickerGroups, pickerModel, providerOf, resolveModel, shownGroups, type CapyModelList, type ModelChoice, type ModelDefaults, type PickerModel } from '../../shared/capyModels';
import { levelPick, moveLocalPick } from '../../shared/paneModel';
import { I } from './icons';
import { ModelProviderMark } from './ProviderMark';
import { useCapyModels } from './integrationsData';
import './ModelPicker.css';
import { useT } from '../../shared/i18n/react';

const WIDTH = 320;

const chatModelKey = (id: string) => `yoji.chatModel.${id}`;
function readChatModel(id: string): ModelChoice | null {
  try {
    const v: unknown = JSON.parse(globalThis.localStorage?.getItem(chatModelKey(id)) ?? 'null');
    return v && typeof v === 'object' && typeof (v as ModelChoice).modelId === 'string' ? (v as ModelChoice) : null;
  } catch {
    return null;
  }
}

/**
 * A plain Capy chat's pick an older build kept on this Mac (localStorage `yoji.chatModel.<id>`), moved once to the
 * deployment's `chat:<id>` so every device shares it: written only while the deployment has none for the chat, then
 * dropped here either way.
 */
export function useMoveLocalChatModel(id: string, thread: boolean, defaults: ModelDefaults | null, save: ((key: string, model: ModelChoice) => Promise<unknown>) | undefined): void {
  const step = thread && readChatModel(id) ? moveLocalPick(defaults, id) : null;
  useEffect(() => {
    if (!step || step === 'wait') return;
    const local = readChatModel(id);
    const drop = () => {
      try {
        globalThis.localStorage?.removeItem(chatModelKey(id));
      } catch {}
    };
    if (step === 'clear' || !local || !save) return drop();
    void save(`chat:${id}`, local).then(drop, () => undefined);
  }, [id, step]);
}

export interface ModelPickerProps {
  /** The pick at this level; null follows the levels under it. */
  value: ModelChoice | null;
  /** Gets null when the pick is what the levels under it already resolve to, so the level follows them again. */
  onChange: (next: ModelChoice | null) => void;
  /** Which level this picker sets, such as "Agent default", "Workspace default" or "This chat". */
  caption: string;
  /** The levels under this one that a level with no pick follows, before Capy's own default. */
  inherit?: { agent?: ModelChoice | null; workspace?: ModelChoice | null };
  disabled?: boolean;
  /** `composer`: the composer's bottom-left pill, as in Capy's composer: provider mark, model name, then its effort and modes. */
  variant?: 'composer';
  /** The catalog to pick from instead of Capy's, such as yoji Agent's connected keys (AgentModelPicker). */
  models?: { list: CapyModelList | null; error: string | null; loading: boolean; retry: () => void };
  /** Why the pick isn't in effect, shown as a dot on the pill and its tooltip. */
  note?: string | null;
  /** Set while no model is connected: the pill reads Connect a model and opens where providers connect. */
  onConnect?: () => void;
}

type Row = { kind: 'model'; model: PickerModel } | { kind: 'older' };

export function ModelPicker({ value, onChange, caption, inherit, disabled, variant, models, note, onConnect }: ModelPickerProps): ReactElement {
  const t = useT();
  const capy = useCapyModels(!models);
  const { list, error, loading, retry } = models ?? capy;
  const [open, setOpen] = useState(false);
  const pill = useRef<HTMLButtonElement>(null);
  const refresh = models ? undefined : capy.refresh;
  useEffect(() => {
    if (open) refresh?.();
  }, [open, refresh]);
  const choice = list ? resolveModel({ chat: value, ...inherit, list }).choice : null;
  const label = list && choice ? choiceLabel(choice, list) : null;
  const composer = variant === 'composer';
  const picked = list && choice ? list.items.find((m) => m.id === choice.modelId) : undefined;
  const tail = choice ? choiceTail(choice) : '';
  return (
    <>
      <button
        ref={pill}
        type="button"
        className={`mpk-pill ${composer ? 'mpk-comp' : ''} ${open ? 'on' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={onConnect ? t('agents.model.labelNone', { caption }) : label ? t('agents.model.label', { caption, model: label }) : t('agents.model.labelLoading', { caption })}
        title={note ?? (picked ? (picked.route === 'capy' ? t('agents.model.runsOnCredits') : t('agents.model.runsOn', { route: picked.billing })) : undefined)}
        disabled={disabled}
        onClick={() => (onConnect ? onConnect() : setOpen((o) => !o))}
      >
        {onConnect ? (
          <span className="mpk-pill-lab">{t('agents.model.connect')}</span>
        ) : composer && list && choice ? (
          <>
            <span className="mpk-mark">
              <ModelProviderMark provider={providerOf(choice.modelId)} size={14} />
            </span>
            <span className="mpk-pill-lab">{picked?.name ?? choice.modelId}</span>
            {tail ? <span className="mpk-pill-tail">{tail}</span> : null}
          </>
        ) : label ? <span className="mpk-pill-lab">{label}</span> : error ? <span className="mpk-pill-lab">{t('agents.model.model')}</span> : <span className="mpk-skel mpk-skel-pill" aria-hidden />}
        {note ? <span className="mpk-note" aria-label={note} /> : null}
        {I.chev}
      </button>
      {open ? (
        <Popover
          anchor={pill.current}
          variant={variant}
          list={list}
          error={error}
          loading={loading}
          retry={retry}
          value={value}
          onChange={onChange}
          caption={caption}
          inherit={inherit}
          close={(refocus) => {
            setOpen(false);
            if (refocus) pill.current?.focus();
          }}
        />
      ) : null}
    </>
  );
}

function Popover({ anchor, variant, list, error, loading, retry, value, onChange, caption, inherit, close }: Omit<ModelPickerProps, 'disabled'> & { anchor: HTMLElement | null; list: CapyModelList | null; error: string | null; loading: boolean; retry: () => void; close: (refocus: boolean) => void }): ReactElement {
  const t = useT();
  const root = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null), scroller = useRef<HTMLDivElement>(null), pointer = useRef<{ x: number; y: number } | null>(null);
  const [q, setQ] = useState('');
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; maxHeight?: number }>({ left: -9999, top: 0 });
  const [older, setOlder] = useState(false);
  const fallback = list ? resolveModel({ ...inherit, list }).choice : null;
  const current = list ? resolveModel({ chat: value, ...inherit, list }).choice : null;
  const inUse = current?.modelId;
  const all = useMemo(() => (list ? pickerGroups(list) : []), [list]);
  const searching = !!q.trim();
  const groups = useMemo(() => shownGroups(all, { query: q, all: older, keep: inUse }), [all, q, older, inUse]);
  const folded = useMemo(() => foldedCount(all, inUse), [all, inUse]);
  const rows: Row[] = useMemo(() => [...groups.flatMap((g) => g.models.map((model) => ({ kind: 'model' as const, model }))), ...(!searching && folded ? [{ kind: 'older' as const }] : [])], [groups, searching, folded]);
  const [at, setAt] = useState(() => Math.max(0, rows.findIndex((r) => r.kind === 'model' && r.model.id === inUse)));
  const model = list && current ? list.items.find((m) => m.id === current.modelId) : undefined;
  const shown = model ? pickerModel(model) : null;
  const levels = shown ? shown.efforts.filter((r) => r !== 'none').length : 0;

  useLayoutEffect(() => {
    const r = anchor?.getBoundingClientRect();
    if (!r) return;
    const left = Math.max(8, Math.min(variant === 'composer' ? r.left : r.right - WIDTH, window.innerWidth - WIDTH - 8));
    setPos(r.top > window.innerHeight / 2 ? { left, bottom: window.innerHeight - r.top + 6, maxHeight: Math.min(480, r.top - 14) } : { left, top: r.bottom + 6, maxHeight: Math.min(480, window.innerHeight - r.bottom - 14) });
  }, [anchor]);
  useEffect(() => {
    input.current?.focus();
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!root.current?.contains(t) && !anchor?.contains(t)) close(false);
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [anchor]);
  const loaded = !!list;
  useEffect(() => {
    if (loaded && !q.trim()) setAt(Math.max(0, rows.findIndex((r) => r.kind === 'model' && r.model.id === inUse)));
  }, [loaded]);
  const toggled = useRef(false);
  useEffect(() => {
    if (!toggled.current) return;
    toggled.current = false;
    setAt(rows.findIndex((r) => r.kind === 'older'));
  }, [older]);
  useLayoutEffect(() => {
    scroller.current?.querySelector('.mpk-opt.at')?.scrollIntoView({ block: 'nearest' });
  }, [at, q]);

  /** Sets this level to `next`, fitted to its model, or back to following the levels under it when they already run it. */
  const pick = (next: ModelChoice) => {
    if (!list || !fallback) return;
    onChange(levelPick(list, inherit, next));
  };
  const pickRow = (row: Row | undefined) => {
    if (!row || !list) return;
    if (row.kind === 'older') return (toggled.current = true), setOlder((o) => !o);
    pick({ modelId: row.model.id, reasoningMode: current?.reasoningMode, modes: current?.modes });
  };
  const tune = (patch: Partial<ModelChoice>) => current && pick({ ...current, ...patch });

  /** Only a real move of the pointer highlights a row; Chromium also sends one when the list scrolls under a still pointer. */
  const moved = (e: ReactMouseEvent) => {
    const was = pointer.current;
    pointer.current = { x: e.clientX, y: e.clientY };
    return !!was && (was.x !== e.clientX || was.y !== e.clientY);
  };
  let n = -1;
  const option = (row: Row, key: string, body: ReactElement) => {
    const i = ++n;
    const selected = row.kind === 'model' && row.model.id === inUse;
    return (
      <div key={key} role="option" aria-selected={selected} className={`mpk-opt ${row.kind === 'older' ? 'mpk-older' : ''} ${i === at ? 'at' : ''}`} onMouseMove={(e) => moved(e) && i !== at && setAt(i)} onClick={() => pickRow(row)}>
        {body}
        {row.kind === 'older' ? null : <span className="mpk-tick">{selected ? I.check : null}</span>}
      </div>
    );
  };

  return createPortal(
    <div
      ref={root}
      className="pop mpk"
      role="dialog"
      aria-label={t('agents.model.dialog', { caption })}
      style={{ width: WIDTH, ...pos }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') return e.preventDefault(), close(true);
        if ((e.target as HTMLElement).closest('.mpk-foot')) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          return setAt(Math.max(0, Math.min(rows.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1))));
        }
        if (e.key === 'Enter' && rows[at]) {
          e.preventDefault();
          pickRow(rows[at]);
          if (rows[at].kind !== 'older') close(true);
        }
      }}
    >
      {variant === 'composer' ? null : <div className="mpk-cap">{caption}</div>}
      <label className="mpk-search">
        {I.search}
        <input
          ref={input}
          value={q}
          placeholder={t('agents.model.search')}
          aria-label={t('agents.model.search')}
          spellCheck={false}
          onChange={(e) => {
            setQ(e.target.value);
            setAt(0);
          }}
        />
      </label>
      <div ref={scroller} className="mpk-list" role="listbox" aria-label={t('agents.model.models')}>
        {list ? (
          <>
            {groups.map((g) => (
              <div key={g.provider} role="group" aria-label={g.label}>
                {g.models.map((m) =>
                  option(
                    { kind: 'model', model: m },
                    m.id,
                    <>
                      <span className="mpk-mark">
                        <ModelProviderMark provider={g.provider} />
                      </span>
                      <span className="mpk-name">{m.name}</span>
                      <span className="mpk-via" title={m.credits ? t('agents.model.runsOnCredits') : t('agents.model.runsOnYour', { route: m.billing })}>
                        {m.billing.replace(/^.+ \((.+)\) key$/i, '$1 key')}
                      </span>
                    </>,
                  ),
                )}
              </div>
            ))}
            {groups.length ? null : <div className="mpk-empty">{t('agents.model.noMatch')}</div>}
            {!searching && folded ? option({ kind: 'older' }, 'older', <span className="mpk-name">{older ? t('agents.model.hideOlder') : t('agents.model.showOlder', { count: folded })}</span>) : null}
          </>
        ) : error ? (
          <div className="mpk-err" role="alert">
            <span>{error}</span>
            <button type="button" className="btn" disabled={loading} onClick={retry}>
              {t(loading ? 'agents.model.retrying' : 'agents.model.retry')}
            </button>
          </div>
        ) : (
          <div className="mpk-loading" aria-busy aria-label={t('agents.model.loading')}>
            {[62, 48, 70, 55, 40].map((w, i) => (
              <span key={i} className="mpk-skel" style={{ width: `${w}%` }} />
            ))}
          </div>
        )}
      </div>
      {shown && current && (levels || shown.modes.length) ? (
        <div className="mpk-foot">
          {levels ? (
            <div className="mpk-effort" role="radiogroup" aria-label={t('agents.model.effort')}>
              {shown.efforts.map((r) => (
                <button key={r} type="button" role="radio" aria-checked={current.reasoningMode === r} title={t('agents.model.effortLevel', { level: effortLabel(r) })} className={current.reasoningMode === r ? 'on' : ''} onClick={() => tune({ reasoningMode: r })}>
                  {effortShort(r)}
                </button>
              ))}
            </div>
          ) : null}
          {shown.modes.length ? (
            <div className="mpk-modes">
              {shown.modes.map((k) => (
                <button key={k} type="button" aria-pressed={!!current.modes?.[k]} className={`mpk-mode ${current.modes?.[k] ? 'on' : ''}`} onClick={() => tune({ modes: { ...current.modes, [k]: !current.modes?.[k] } })}>
                  {modeLabel(k)}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>,
    document.body,
  );
}
