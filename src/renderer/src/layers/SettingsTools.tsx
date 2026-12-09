// Settings › MCP servers: remote MCP servers whose tools yoji Agent may call while it answers.
// Each server is a row with its initial, a status dot (connected, error or off), how many tools are
// on and a switch; it opens to its tools, each with Allow and Always run. Always run is yoji's "run without asking": a
// tool without it shows a card with its arguments and Run, a tool that always asks can't take it, and after the agent
// reads Inbox, docs or a tool's answer, a tool that could send text out asks anyway (src/shared/toolTrust.ts). Add MCP
// server takes a URL with an optional Bearer token, or a pasted mcp.json. Convex makes every call, so there are no
// local (stdio) servers. Tokens are stored encrypted on the deployment (convex/toolSources.ts).
import { useEffect, useState, type ReactElement } from 'react';
import { toolAllow, toolConnect, toolDocs, toolEnable, toolList, toolRemove, useToolSources, type AgentConn, type ListedTool, type ToolSourcesStatus } from '../../../shared/agentClient';
import { nameFromUrl, parseMcpConfig } from '../../../shared/mcpConfig';
import { errorText, useAgentConn } from '../data';
import { I } from '../icons';
import { toast } from '../store';
import type { Translate } from '../../../shared/i18n';
import { useT } from '../../../shared/i18n/react';
import './SettingsModels.css';
import './SettingsTools.css';

const fail = (e: unknown) => toast(errorText(e), false, 'error');

type Source = ToolSourcesStatus['sources'][number];
type Dot = 'ok' | 'bad' | 'off' | 'wait';

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

export function SettingsTools(): ReactElement {
  const conn = useAgentConn(), status = useToolSources(conn);
  const [adding, setAdding] = useState(false);
  const t = useT();
  return (
    <>
      <header className="st-ph">
        <div>
          <h1>{t('settings.nav.tools')}</h1>
          <p>{t('settings.tools.desc')}</p>
          <p>{t('settings.tools.capyNote')}</p>
        </div>
      </header>
      <div className="st-card mcp-list" aria-busy={!status}>
        {!status ? (
          <div className="st-row sm-skel" aria-label={t('settings.tools.loading')}><i /><i /></div>
        ) : (
          <>
            {status.docs && conn ? <DocsRow docs={status.docs} conn={conn} /> : null}
            {conn ? status.sources.map((s) => <ServerRow key={s._id} s={s} conn={conn} />) : null}
            {conn && adding ? (
              <AddServer conn={conn} onClose={() => setAdding(false)} />
            ) : (
              <button type="button" className="mcp-row mcp-add" disabled={!conn} onClick={() => setAdding(true)}>
                <span className="mcp-tile">{I.plus}</span>
                <span className="st-rt">
                  <b>{t('settings.tools.add')}</b>
                  <span>{t(status.sources.length || status.docs ? 'settings.tools.addHint' : 'settings.tools.addHintEmpty')}</span>
                </span>
              </button>
            )}
          </>
        )}
      </div>
      <p className="st-note">{t('settings.tools.remoteOnly')}</p>
    </>
  );
}

/** A server's head: its initial with the status dot, its name and what's on, the chevron, and its switch. */
function Head({ name, dot, sub, full, open, onOpen, on, onSwitch }: { name: string; dot: Dot; sub: string; full?: string; open: boolean; onOpen: () => void; on: boolean; onSwitch: () => void }): ReactElement {
  const t = useT();
  return (
    <div className="mcp-row">
      <button type="button" className="mcp-open" aria-expanded={open} onClick={onOpen}>
        <span className="mcp-tile" aria-hidden="true">
          {(name.trim()[0] ?? '?').toUpperCase()}
          <i className={`mcp-dot ${dot}`} />
        </span>
        <span className="st-rt">
          <b>{name}</b>
          <span className={dot === 'bad' ? 'st-warn' : undefined} title={full}>
            <em>{sub}</em>
            <span className={`mcp-chev ${open ? 'up' : ''}`}>{I.chev}</span>
          </span>
        </span>
      </button>
      <button type="button" role="switch" aria-checked={on} aria-label={t('settings.useName', { name })} className={`st-sw ${on ? 'on' : ''}`} onClick={onSwitch}>
        <i />
      </button>
    </div>
  );
}

const count = (t: Translate, n: number, of?: number) => (of !== undefined && of !== n ? t('settings.tools.nOfEnabled', { n, count: of }) : t('settings.tools.nEnabled', { count: n }));

function ServerRow({ s, conn }: { s: Source; conn: AgentConn }): ReactElement {
  const on = !s.disabled;
  const [open, setOpen] = useState(false);
  const [listed, setListed] = useState<ListedTool[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const t = useT();
  useEffect(() => {
    if (!on) return;
    let live = true;
    setErr(null);
    void toolList(conn, s._id).then((l) => live && setListed(l), (e) => live && setErr(errorText(e)));
    return () => void (live = false);
  }, [conn, s._id, on]);
  const dot: Dot = !on ? 'off' : err ? 'bad' : listed ? 'ok' : 'wait';
  const sub = !on ? t('settings.off') : err ? err.replace(/\s*\(.*$/s, '') : count(t, s.tools.length, listed?.length);
  const save = (tools: string[], auto: string[]) => void toolAllow(conn, s._id, tools, auto.filter((x) => tools.includes(x))).catch(fail);
  const tools: ListedTool[] = listed ?? s.tools.map((name) => ({ name, description: '', readOnly: false, auto: false, asks: false }));
  return (
    <div className="mcp-srv">
      <Head name={s.name} dot={dot} sub={sub} full={err ?? undefined} open={open} onOpen={() => setOpen(!open)} on={on} onSwitch={() => void toolEnable(conn, s._id, !on).catch(fail)} />
      {open ? (
        <div className="mcp-body">
          {tools.map((tool) => {
            const allowed = s.tools.includes(tool.name), auto = allowed && !tool.asks && s.auto.includes(tool.name);
            return (
              <ToolLine
                key={tool.name}
                tool={tool}
                allowed={allowed}
                auto={auto}
                locked={!listed || !on}
                last={allowed && s.tools.length === 1}
                onAllow={() => save(allowed ? s.tools.filter((x) => x !== tool.name) : [...s.tools, tool.name], s.auto)}
                onAuto={() => save(s.tools, auto ? s.auto.filter((x) => x !== tool.name) : [...s.auto, tool.name])}
              />
            );
          })}
          <div className="mcp-foot">
            <span>{hostOf(s.url)}{s.hasToken ? ` · ${t('settings.tools.bearer')}` : ''}</span>
            <button type="button" className="btn ghost" onClick={() => void toolRemove(conn, s._id).then(() => toast(t('settings.tools.removed', { name: s.name })), fail)}>{t('settings.remove')}</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** One tool: its name and description, Always run, and Allow. */
function ToolLine({ tool, allowed, auto, locked, last, onAllow, onAuto }: { tool: ListedTool; allowed: boolean; auto: boolean; locked: boolean; last?: boolean; onAllow?: () => void; onAuto?: () => void }): ReactElement {
  const t = useT();
  const hint = tool.asks ? t('settings.tools.alwaysAsks') : auto && !tool.auto ? t('settings.tools.runsWithoutCard') : tool.readOnly ? '' : t('settings.tools.mayChange');
  return (
    <div className={`mcp-tool ${allowed ? '' : 'off'}`}>
      <span className="st-rt">
        <b>{tool.name}</b>
        {tool.description || hint ? <span>{[tool.description, hint].filter(Boolean).join(' · ')}</span> : null}
      </span>
      <button type="button" className={`mcp-auto ${auto ? 'on' : ''}`} aria-pressed={auto} aria-label={t('settings.tools.alwaysRunName', { name: tool.name })} disabled={locked || !allowed || tool.asks} onClick={onAuto}>
        {t('settings.tools.alwaysRun')}
      </button>
      <button type="button" role="switch" aria-checked={allowed} aria-label={t('settings.tools.allowName', { name: tool.name })} title={last ? t('settings.tools.turnOffInstead') : undefined} className={`st-sw ${allowed ? 'on' : ''}`} disabled={locked || last} onClick={onAllow}>
        <i />
      </button>
    </div>
  );
}

/** The deployment's built-in docs tools: read-only, always run, and on or off as one. */
function DocsRow({ docs, conn }: { docs: NonNullable<ToolSourcesStatus['docs']>; conn: AgentConn }): ReactElement {
  const [open, setOpen] = useState(false);
  const t = useT();
  const { on, name } = docs, tools: ListedTool[] = docs.tools.map((tool) => ({ ...tool, readOnly: true, auto: true, asks: false }));
  return (
    <div className="mcp-srv">
      <Head name={name} dot={on ? 'ok' : 'off'} sub={on ? t('settings.tools.builtIn', { tools: count(t, tools.length) }) : t('settings.off')} open={open} onOpen={() => setOpen(!open)} on={on} onSwitch={() => void toolDocs(conn, !on).catch(fail)} />
      {open ? (
        <div className="mcp-body">
          {tools.map((tool) => <ToolLine key={tool.name} tool={tool} allowed auto locked />)}
        </div>
      ) : null}
    </div>
  );
}

function AddServer({ conn, onClose }: { conn: AgentConn; onClose: () => void }): ReactElement {
  const [mode, setMode] = useState<'url' | 'json'>('url');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [auth, setAuth] = useState<'none' | 'bearer'>('none');
  const [token, setToken] = useState('');
  const [json, setJson] = useState('');
  const [notes, setNotes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const t = useT();
  const add = async () => {
    setBusy(true);
    setNotes([]);
    try {
      if (mode === 'url') {
        const label = name.trim() || nameFromUrl(url.trim());
        await toolConnect(conn, label, url, auth === 'bearer' ? token : '');
        toast(t('settings.added', { name: label }));
        onClose();
        return;
      }
      const cfg = parseMcpConfig(json);
      const out = cfg.skipped.map((x) => `${x.name} ${x.why}.`);
      let added = 0;
      for (const srv of cfg.servers) {
        try {
          await toolConnect(conn, srv.name, srv.url, srv.token);
          added++;
        } catch (e) {
          out.push(`${srv.name}: ${errorText(e).replace(/\s*\(.*$/s, '')}`);
        }
      }
      if (added) toast(t('settings.tools.addedN', { count: added }));
      if (!out.length) onClose();
      else setNotes(out);
    } catch (e) {
      mode === 'url' ? fail(e) : setNotes([errorText(e)]);
    } finally {
      setBusy(false);
    }
  };
  const ready = mode === 'url' ? !!url.trim() && (auth === 'none' || !!token.trim()) : !!json.trim();
  return (
    <form className="mcp-addform" onSubmit={(e) => (e.preventDefault(), ready && !busy && void add())}>
      <div className="mcp-addhead">
        <b>{t('settings.tools.add')}</b>
        <div className="seg" role="radiogroup" aria-label={t('settings.tools.addBy')}>
          <button type="button" role="radio" aria-checked={mode === 'url'} className={mode === 'url' ? 'on' : ''} onClick={() => (setMode('url'), setNotes([]))}>URL</button>
          <button type="button" role="radio" aria-checked={mode === 'json'} className={mode === 'json' ? 'on' : ''} onClick={() => (setMode('json'), setNotes([]))}>mcp.json</button>
        </div>
      </div>
      {mode === 'url' ? (
        <div className="mcp-fields">
          <label>
            <span>{t('settings.tags.name')}</span>
            <input className="st-in" value={name} spellCheck={false} placeholder={nameFromUrl(url.trim()) || t('settings.tools.namePlaceholder')} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            <span>URL</span>
            <input className="st-in" value={url} spellCheck={false} autoFocus placeholder="https://example.com/mcp" onChange={(e) => setUrl(e.target.value)} />
          </label>
          <label>
            <span>{t('settings.tools.auth')}</span>
            <span className="mcp-auth">
              <select className="dsel" aria-label={t('settings.tools.auth')} value={auth} onChange={(e) => setAuth(e.target.value as 'none' | 'bearer')}>
                <option value="none">{t('settings.none')}</option>
                <option value="bearer">{t('settings.tools.bearer')}</option>
              </select>
              {auth === 'bearer' ? <input className="st-in" type="password" aria-label={t('settings.tools.token')} value={token} placeholder={t('settings.tools.token')} onChange={(e) => setToken(e.target.value)} /> : null}
            </span>
          </label>
        </div>
      ) : (
        <textarea className="st-in mcp-json" aria-label="mcp.json" spellCheck={false} autoFocus value={json} placeholder={'{\n  "mcpServers": {\n    "docs": { "url": "https://example.com/mcp", "headers": { "Authorization": "Bearer …" } }\n  }\n}'} onChange={(e) => (setJson(e.target.value), setNotes([]))} />
      )}
      {notes.length ? <ul className="mcp-notes">{notes.map((n) => <li key={n}>{n}</li>)}</ul> : null}
      <div className="mcp-actions">
        <button type="button" className="btn ghost" onClick={onClose}>{t('settings.cancel')}</button>
        <button type="submit" className="btn pri" disabled={!ready || busy}>{t(busy ? 'settings.adding' : 'settings.add')}</button>
      </div>
    </form>
  );
}
