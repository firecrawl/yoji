// A plain chat in Agents › Chats: a conversation with a model (convex/plainChats.ts) that can
// search the web while Settings › Chats has a Firecrawl key and web search on. A reply's searches and pages read show as
// its steps (AgentPanel's Work), folded once it answers, and the pages its answer cites as links under it. A new one has the model pill, which starts on Settings › Chats' default model and effort; a chat
// that started names its model beside its title and keeps it, and its pill then sets only its effort. The pill's effort
// row is the composer's (ModelPicker), with the levels the model takes, and every send carries the effort it shows.
// Images and PDFs attach with the paperclip, a paste, or a drop anywhere on the pane (focused or not, empty or not) when
// the chat's model reads them (src/shared/chatFiles.ts); on a model that reads text only, each of those says so instead.
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { plainReasoning, plainRetry, plainSend, useAgentMessages, useAgentModel, usePlainChats, useWebSearch, type AgentMessage } from '../../shared/agentClient';
import { chatChoice, chatMaker, choiceOf, type AgentModelRef } from '../../shared/agentModels';
import { resolveModel } from '../../shared/capyModels';
import { chatAccept, chatFileRefusal, chatRunsOn, chatTakes } from '../../shared/chatFiles';
import { plainDraftKey } from '../../shared/drafts';
import type { IntegrationsSource } from '../../shared/integrations';
import { mediaTypeOf, plainFiles, UPLOAD_LIMITS, UPLOAD_MAX, uploadsBlock } from '../../shared/uploads';
import { useAgentModels } from './AgentModelPicker';
import { openExternal, useCapyModels } from './integrationsData';
import { alertIcon, Work } from './AgentPanel';
import { ModelPicker } from './ModelPicker';
import { ChatFace, ChatPicker, defaultPick } from './AgentsBeta';
import { AgentPaneHead, ThinkingIcon } from './agentsUi';
import { openFile, SentFileChip } from './attachFiles';
import { useAutoGrow, useStickToBottom } from './autoGrow';
import { sendIcon } from './Captains';
import { errorText, useAgentConn } from './data';
import { Folded } from './Folded';
import { ChannelPicker, ChipField, useChannelTags, withChannelChips } from './ChannelTags';
import { I } from './icons';
import { Lightbox, type Shown } from './Inbox';
import { Markdown } from './Markdown';
import { DropPane, useDropInto } from './paneDrop';
import { toast } from './store';
import { UploadChips, useUploads } from './uploads';
import { plainKey } from '../../shared/agentsPanel';
import { useT } from '../../shared/i18n/react';
import { chatLeaked, chatReply } from '../../shared/webSearch';

/** The plain chat a row key in the Agents list names (agentsPanel plainKey). */
export const plainOf = (key: string | null): string | null => (key?.startsWith('plain:') ? key.slice(6) : null);

/** The images and PDFs on a message of yours: photos open in the lightbox, a PDF in its Mac app. */
function PlainFiles({ files, onShow }: { files: NonNullable<AgentMessage['files']>; onShow: (s: Shown) => void }): ReactElement {
  const t = useT();
  const pics = files.filter((f) => f.type.startsWith('image/') && f.url), images = pics.map((f) => ({ url: f.url!, name: f.name }));
  return (
    <div className="ag-files">
      {files.map((f, i) => f.type.startsWith('image/') ? (
        <button key={i} type="button" className="ag-file ag-file-pic" title={f.name} aria-label={t('agents.list.viewFile', { name: f.name })} disabled={!f.url} onClick={() => onShow({ images, start: pics.indexOf(f) })}>
          {f.url ? <img src={f.url} alt={f.name} /> : null}
        </button>
      ) : (
        <SentFileChip key={i} name={f.name} type={f.type} bytes={f.bytes} disabled={!f.url} original={f.url ? () => Promise.resolve(f.url!) : null} onOpen={() => f.url && void openFile(f.name, f.url).then((failed) => failed && toast(t('agents.list.openFailed', { name: f.name, error: failed }), false, 'error'))} />
      ))}
    </div>
  );
}

/** Hands the surrounding DropPane this chat's attach, from inside it where useDropInto finds the pane. */
function DropInto({ attach }: { attach: ((files: FileList) => void) | null }): null {
  useDropInto(attach);
  return null;
}

/** `id` null is a new chat: nothing exists until its first send, which calls onStarted with the chat's row key. */
export function PlainChatPane({ id, source, onStarted }: { id: string | null; source: IntegrationsSource | null; onStarted?: (key: string) => void }): ReactElement {
  const t = useT();
  const conn = useAgentConn(), chats = usePlainChats(conn), messages = useAgentMessages(conn, id), start = useAgentModel(conn), { built, status } = useAgentModels(), catalog = useCapyModels().list;
  const chat = id ? chats?.find((c) => c._id === id) : undefined;
  const web = useWebSearch(conn);
  const [model, setModel] = useState<AgentModelRef | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  const requestId = useRef(crypto.randomUUID());
  const box = useRef<HTMLTextAreaElement>(null), doc = useRef<HTMLDivElement>(null), picker = useRef<HTMLInputElement>(null);
  const ups = useUploads('plain', source, plainDraftKey(id));
  useAutoGrow(box, text);
  useStickToBottom(doc);
  const tags = useChannelTags(box, text, setText);
  useEffect(() => box.current?.focus(), [id]);
  const pick = id ? chat?.model ?? defaultPick(start) : model ?? defaultPick(start);
  const modelName = (built && built.list.items.find((x) => x.id === choiceOf(built.refs, pick)?.modelId)?.name) || undefined;
  const runs = built ? chatChoice(built, id ? { pick: chat?.model, inherit: defaultPick(start), reasoning: chat?.reasoning } : { pick: model, inherit: defaultPick(start) }) : null;
  const own = built && runs && id ? built.list.items.find((x) => x.id === runs.modelId) : undefined;
  const lone = own && own.reasoningModes.some((r) => r !== 'none') ? { items: [own], default: { modelId: own.id, source: 'chat' } } : null;
  const on = chatRunsOn(status, id ? chat?.model : model, defaultPick(start));
  const takes = on ? chatTakes(on.kind, on.model) : [];
  const off = t('chats.files.off', { model: modelName ?? on?.model ?? '' });
  const misfit = ups.list.find((u) => chatFileRefusal(takes, { name: u.name, type: u.type, size: 1 }));
  const block = misfit ? (takes.length ? chatFileRefusal(takes, { name: misfit.name, type: misfit.type, size: 1 }) : off) : uploadsBlock(ups.list);
  const working = !!messages?.some((m) => m.status === 'working');
  /** The paperclip, a paste and a drop all come here: a model that reads text only says so, and a PDF it can't read is refused by name. */
  const attach = (files: FileList | File[]) => {
    box.current?.focus();
    if (!takes.length) return void toast(off, false, 'error');
    const all = [...files], pdfs = takes.includes('pdf') ? [] : all.filter((f) => mediaTypeOf(f) === 'application/pdf');
    if (pdfs[0]) toast(chatFileRefusal(takes, { name: pdfs[0].name, type: 'application/pdf', size: pdfs[0].size })!, false, 'error');
    const rest = all.filter((f) => !pdfs.includes(f));
    if (rest.length) ups.add(rest);
  };
  const pasted = useRef(attach);
  pasted.current = attach;
  /** A paste while nothing in the window has focus, or focus is on this chat but not in a field, attaches too. */
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const el = document.activeElement, pane = doc.current?.closest('article');
      if (e.defaultPrevented || !e.clipboardData?.files.length) return;
      if (el && el !== document.body && !pane?.contains(el)) return;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable)) return;
      e.preventDefault();
      pasted.current(e.clipboardData.files);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, []);
  const send = async () => {
    const body = text.trim(), sentUps = ups.list;
    if ((!body && !sentUps.length) || !conn || sending || working) return;
    if (block) return void toast(block, false, 'error');
    setSending(true);
    try {
      const r = await plainSend(conn, body ? tags.encode(body) : '', id, requestId.current, id ? null : model ?? defaultPick(start), runs?.reasoningMode, plainFiles(sentUps));
      requestId.current = crypto.randomUUID();
      setText('');
      tags.clear();
      ups.set([]);
      if (!id) onStarted?.(plainKey(r.chatId));
    } catch (e) {
      toast(errorText(e), false, 'error');
    } finally {
      setSending(false);
    }
  };
  const title = chat?.title ?? t('chats.new');
  const rows = useMemo(() => (messages ?? []).map((m, i, all) => {
    const failed = m.status === 'error' || (m.status === 'done' && chatLeaked(m.text));
    return m.role === 'user' ? (
      <div key={m._id} className="ag-you" data-place={m._id}>
        {m.text ? <div className="ag-bubble" dir="auto"><Folded text={m.text} render={withChannelChips} /></div> : null}
        {m.files?.length ? <PlainFiles files={m.files} onShow={setShown} /> : null}
      </div>
    ) : m.status === 'working' && !m.steps?.length ? (
      <div key={m._id} className="ag-wait" role="status"><ThinkingIcon size={14} live /><span className="ag-shimmer">{t('chats.thinking')}</span></div>
    ) : (
      <div key={m._id} className="ag-msg" data-place={m._id}>
        <div className="ag-msg-b">
          {m.steps?.length ? <Work m={m} /> : null}
          {failed ? (
            <div className="ya-error" role="alert">
              <span className="ic">{alertIcon}</span>
              <span className="t">{m.status === 'error' ? m.text || t('agents.panel.failed') : t('chats.unfinished')}</span>
              {i === all.length - 1 && conn ? <button type="button" className="ya-btn" onClick={() => void plainRetry(conn, m._id).catch((e: unknown) => toast(errorText(e), false, 'error'))}>{t('agents.panel.tryAgain')}</button> : null}
            </div>
          ) : m.status !== 'working' ? <Markdown className="ag-text" text={chatReply(m.text)} /> : null}
          {m.status === 'done' && !failed && m.sources?.length ? (
            <div className="ya-src ag-web-src" aria-label={t('agents.panel.sources')}>
              {m.sources.filter((x) => x.kind === 'url').map((x) => <button key={x.id} type="button" className="url" title={x.id} onClick={() => openExternal(x.id)}>{x.label}</button>)}
            </div>
          ) : null}
        </div>
      </div>
    );
  }), [messages, t, conn]);
  return (
    <DropPane className="ibx-pane ag-pane ag-plain" label={title}>
      <DropInto attach={conn ? attach : null} />
      <AgentPaneHead face={<ChatFace source="model" company={chatMaker(status, start, id ? chat?.model : model, catalog)} size={20} />} title={title} via={modelName} />
      <div className="ibx-doc ag-doc" ref={doc}>
        {!id ? <div className="ag-none">{t('agents.list.plainIntro')}{web ? <span className="ag-web-note">{t(web.on ? 'chats.web.on' : !web.enabled ? 'chats.web.off' : web.workspace === 'unavailable' ? 'chats.web.unavailable' : 'chats.web.noKey')}</span> : null}</div> : null}
        {rows}
      </div>
      <div className="ibx-reply cap-reply cap-reply-beta">
        <div className="ibx-reply-main">
          <UploadChips up={ups} disabled={sending} />
          {misfit && block ? <div className="up-err" role="alert">{block}</div> : null}
          <ChannelPicker tags={tags} />
          <ChipField tags={tags}>
          <textarea
            ref={box}
            dir="auto"
            rows={1}
            value={text}
            placeholder={t(id ? 'chats.reply' : 'chats.ask')}
            aria-label={t('chats.message')}
            disabled={sending}
            onChange={(e) => (setText(e.target.value), tags.watch(e.target.value, e.target.selectionStart))}
            onPaste={(e) => {
              if (!e.clipboardData.files.length) return;
              e.preventDefault();
              attach(e.clipboardData.files);
            }}
            onKeyDown={(e) => {
              if (tags.onKey(e)) return;
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
          />
          </ChipField>
        </div>
        <input ref={picker} type="file" multiple hidden accept={chatAccept(takes)} onChange={(e) => (e.target.files && attach(e.target.files), (e.target.value = ''))} />
        <div className="cap-reply-row">
          <button
            type="button"
            className="ibx-clip"
            aria-label={t('agents.captain.attach')}
            title={takes.length ? t('agents.captain.attachHint', { limits: takes.includes('pdf') ? UPLOAD_LIMITS.plain : t('chats.files.limitsImages', { count: UPLOAD_MAX }) }) : off}
            aria-disabled={!takes.length || undefined}
            disabled={sending || ups.list.length >= UPLOAD_MAX}
            onClick={() => (takes.length ? picker.current?.click() : toast(off, false, 'error'))}
          >
            {I.plus}
          </button>
          {!id ? (
            <ChatPicker variant="composer" caption={t('chats.new')} model={model} inherit={defaultPick(start)} onModel={setModel} disabled={sending} />
          ) : lone && runs ? (
            <ModelPicker
              variant="composer"
              caption={t('agents.model.effort')}
              value={runs}
              models={{ list: lone, error: null, loading: false, retry: () => {} }}
              disabled={sending || !conn}
              onChange={(next) => {
                const level = (next ?? resolveModel({ list: lone }).choice).reasoningMode;
                if (conn && id && level) void plainReasoning(conn, id, level).catch((e: unknown) => toast(errorText(e), false, 'error'));
              }}
            />
          ) : null}
          <span className="sp" />
          <button type="button" className="ibx-send" aria-label={t('chats.send')} aria-busy={sending || undefined} title={block ?? undefined} disabled={sending || working || (!text.trim() && !ups.list.length) || !!block} onClick={() => void send()}>{sendIcon}</button>
        </div>
      </div>
      {shown ? <Lightbox images={shown.images} start={shown.start} onClose={() => setShown(null)} /> : null}
    </DropPane>
  );
}
