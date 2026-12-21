// A small Markdown reader for agent replies: paragraphs, headings, bullet and numbered lists, code blocks, and inline
// bold, italic, code, links and images, plus pipe tables and "> " quotes. Enough for what the agent writes; anything else stays as plain text.
import type { DriveFile } from './driveFiles';
import { emojify } from './emoji';

/**
 * An image is ![caption](url); Capy writes its attached files as ![caption](file_…), which the apps can't fetch, so they show the caption.
 * A file is a Capy Drive file the text names; the reader never makes one, a chat's drive pass does (driveFiles.ts).
 */
export type Inline = { kind: 'text' | 'bold' | 'italic' | 'code'; text: string } | { kind: 'link' | 'image'; text: string; url: string } | { kind: 'file'; text: string; file: DriveFile };
export type Block =
  | { kind: 'p'; parts: Inline[] }
  | { kind: 'h'; parts: Inline[] }
  | { kind: 'ul' | 'ol'; items: Inline[][] }
  | { kind: 'code'; text: string }
  | { kind: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { kind: 'quote'; blocks: Block[] };

// Doubled markers first: **bold**, __bold__, code, Slack's <url|label> links, images, links and _italic_. A single *pair* is Slack mrkdwn bold (the same agents write).
// A single pass prefers the match that starts first, so *inside* a **bold** span would win; the second pass only sees what the first left as plain text.
const DOUBLED = /(\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`|<(?:https?|mailto):[^|>\s]+(?:\|[^>\n]+)?>|!\[[^\]\n]*\]\([^)\s]+\)|\[[^\]\n]+\]\([a-z][\w+.-]*:[^)\s]+\)|(?<![\w])_[^_\s][^_\n]*_(?![\w]))/g;
const SINGLE = /(?<![\w*])\*(?!\*)[^*\s](?:[^*\n]*[^*\s])?\*(?!\*)(?![\w*])/g;

function spans(text: string, re: RegExp): Inline[] {
  const out: Inline[] = [];
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > at) out.push({ kind: 'text', text: text.slice(at, m.index) });
    const t = m[0];
    if (t.startsWith('**') || t.startsWith('__')) out.push({ kind: 'bold', text: t.slice(2, -2) });
    else if (t.startsWith('*')) out.push({ kind: 'bold', text: t.slice(1, -1) });
    else if (t.startsWith('`')) out.push({ kind: 'code', text: t.slice(1, -1) });
    else if (t.startsWith('![')) {
      const [, caption, url] = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(t)!;
      out.push({ kind: 'image', text: caption.trim(), url });
    } else if (t.startsWith('<')) {
      const [, url, label] = /^<([^|>]+)(?:\|([^>]+))?>$/.exec(t)!;
      out.push({ kind: 'link', text: label ?? url.replace(/^mailto:/, ''), url });
    } else if (t.startsWith('[')) {
      const [, label, url] = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(t)!;
      out.push({ kind: 'link', text: label, url });
    } else out.push({ kind: 'italic', text: t.slice(1, -1) });
    at = m.index! + t.length;
  }
  if (at < text.length) out.push({ kind: 'text', text: text.slice(at) });
  return out;
}

export function inline(text: string): Inline[] {
  return spans(text, DOUBLED).flatMap((p) => (p.kind === 'text' ? spans(p.text, SINGLE) : [p]));
}

const ROW = /^\s*\|.*\|\s*$/, RULE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => inline(c.trim()));

// A quote line starts with ">", which Slack sends as &gt; (or &amp;gt; when escaped twice); ">>>" quotes the rest of the message.
const QUOTE = /^[ \t]*(?:&amp;gt;|&gt;|>)[ \t]?/, REST = /^[ \t]*(?:&amp;gt;|&gt;|>){3}[ \t]?/, MARKS = /^[ \t]*(?:(?:&amp;gt;|&gt;|>)[ \t]?)+/gm;

/** Plain text split into plain and quoted runs, markers stripped: consecutive quote lines are one run, and a bare ">" is a blank line in it. */
export function quoteRuns(src: string): { quote: boolean; text: string }[] {
  const runs: { quote: boolean; text: string }[] = [];
  const add = (quote: boolean, text: string) => {
    const last = runs[runs.length - 1];
    if (last && last.quote === quote) last.text += '\n' + text;
    else runs.push({ quote, text });
  };
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const rest = REST.exec(lines[i]);
    if (rest) { add(true, [lines[i].slice(rest[0].length), ...lines.slice(i + 1)].join('\n')); break; }
    const q = QUOTE.exec(lines[i]);
    add(!!q, q ? lines[i].slice(q[0].length) : lines[i]);
  }
  return runs.map((r) => ({ ...r, text: r.text.replace(/^\s*\n|\n\s*$/g, '') })).filter((r) => r.text.trim());
}

const BULLET = /^\s*[-*•◦▪]\s+(.*)$/, NUMBER = /^\s*\d+[.)]\s+(.*)$/, HEADING = /^#{1,6}\s+(.*)$/, BOLD_LINE = /^\*\*([^*]+)\*\*:?$/;

/** A one-line preview with emoji codes turned into emoji (Slack text in the Inbox), otherwise exactly plainText. */
export const previewText = (src: string): string => plainText(emojify(src));

/** Slack's link markup: <https://x|label>, <mailto:a@b|a@b> or a bare <https://x>. */
const SLACK_LINK = /<((?:https?|mailto):[^|>\s]+)(?:\|([^>\n]+))?>/g;

/** Slack's <url|label> links as their label and a bare <url> as the address, for previews, notifications and copied text. */
export const slackLinkLabels = (text: string): string => text.replace(SLACK_LINK, (_, url: string, label?: string) => label ?? url.replace(/^mailto:/, ''));

const FENCE = /```(?:[\w+#.-]*[ \t]*\n)?([\s\S]*?)(?:```|$)/g, HR = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const LEAD = /^\s*(?:#{1,6}\s+|(?:[-*+•◦▪]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)/;

/**
 * The one plain-text line every preview shows (a chat or agent row, the Inbox, a notification), Markdown read the way the
 * reply itself draws it (inline above): bold, italics, inline code, links and images become their text; headings, list
 * markers, quotes, rules and table pipes go; code blocks go unless they're all there is; whitespace collapses to one
 * line. Asterisks a reply shows as text, like 2 * 3 or 2**10, and anything inside `code` stay as they are.
 */
export function plainText(src: string): string {
  const flat = (text: string) =>
    text
      .replace(MARKS, '')
      .split('\n')
      .filter((l) => !RULE.test(l) && !HR.test(l))
      .map((l) => l.replace(LEAD, '').replace(/^\s*\|\s*|\s*\|\s*$/g, '').replace(/\s*\|\s*/g, ' · '))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  const text = slackLinkLabels(src).replace(/\r\n?/g, '\n');
  const line = flat(text.replace(FENCE, '\n')) || flat(text.replace(FENCE, '\n$1\n'));
  return inline(line).map((p) => p.text).join('').replace(/\s+/g, ' ').trim();
}

/**
 * One line of an outline: `indent` columns in (a column is one list marker's width), then the item's marker ("1.", "•") when
 * the line starts an item. A line that continues an item sits one column further in, under its text.
 */
export type OutlineLine = { kind: 'line'; indent: number; mark?: string; head?: true; parts: Inline[] } | { kind: 'code'; indent: number; text: string } | { kind: 'gap' };

const ITEM = /^(\s*)([-*•+]|\d+[.)])\s+(.*)$/;

/**
 * Markdown line by line, for steps you work through (a Capy issue's description): numbered items keep the numbers they were
 * written with, nested items their depth, and every line break stays. A line indented under an item, or straight after it,
 * continues that item; a blank line is a gap.
 */
export function outline(src: string): OutlineLine[] {
  const out: OutlineLine[] = [], items: { indent: number; text: number }[] = [];
  let fence = false, blank = true;
  for (const raw of src.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n')) {
    const text = raw.trim(), indent = raw.length - raw.trimStart().length;
    if (text.startsWith('```')) { fence = !fence; blank = false; continue; }
    if (fence) { out.push({ kind: 'code', indent: items.length, text: raw.slice(Math.min(indent, items[items.length - 1]?.text ?? 0)) }); continue; }
    if (!text) {
      if (!blank) out.push({ kind: 'gap' });
      blank = true;
      continue;
    }
    const item = ITEM.exec(raw), head = item ? null : /^#{1,6}\s+(.*)$/.exec(text);
    if (item) {
      while (items.length && items[items.length - 1]!.indent >= indent) items.pop();
      out.push({ kind: 'line', indent: items.length, mark: /\d/.test(item[2]!) ? item[2]! : '•', parts: inline(item[3]!.trim()) });
      items.push({ indent, text: raw.length - item[3]!.length });
    } else if (head || (!indent && blank)) {
      items.length = 0;
      out.push({ kind: 'line', indent: 0, ...(head ? { head: true as const } : {}), parts: inline(head ? head[1]! : text) });
    } else {
      while (items.length > 1 && items[items.length - 1]!.text > indent) items.pop();
      out.push({ kind: 'line', indent: items.length, parts: inline(text) });
    }
    blank = false;
  }
  while (out[out.length - 1]?.kind === 'gap') out.pop();
  return out;
}

/**
 * Markdown as blocks. `slack` reads Slack's mrkdwn as a person typed it in Slack: lists, quotes, code and inline styles,
 * but no headings or tables, which Slack draws as plain text.
 */
export function parseMarkdown(src: string, { slack = false }: { slack?: boolean } = {}): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n'), out: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ kind: 'p', parts: inline(para.join('\n')) });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      flush();
      const open = trimmed.slice(3), one = open.length >= 3 && open.endsWith('```');
      if (one) {
        out.push({ kind: 'code', text: open.slice(0, -3) });
        continue;
      }
      const body: string[] = slack && open ? [open] : [];
      while (++i < lines.length && !lines[i].trim().startsWith('```')) {
        const end = slack ? lines[i].trimEnd() : '';
        if (end.endsWith('```')) {
          body.push(end.slice(0, -3));
          break;
        }
        body.push(lines[i]);
      }
      out.push({ kind: 'code', text: body.join('\n') });
      continue;
    }
    if (!trimmed) { flush(); continue; }
    const rest = REST.exec(line);
    if (rest) {
      flush();
      out.push({ kind: 'quote', blocks: parseMarkdown([line.slice(rest[0].length), ...lines.slice(i + 1)].join('\n'), { slack }) });
      break;
    }
    if (QUOTE.test(line)) {
      flush();
      const body: string[] = [];
      for (; i < lines.length && QUOTE.test(lines[i]) && !REST.test(lines[i]); i++) body.push(lines[i].replace(QUOTE, ''));
      i--;
      out.push({ kind: 'quote', blocks: parseMarkdown(body.join('\n'), { slack }) });
      continue;
    }
    if (!slack && ROW.test(line) && RULE.test(lines[i + 1] ?? '')) {
      flush();
      const head = cells(line), rows: Inline[][][] = [];
      i++;
      while (i + 1 < lines.length && ROW.test(lines[i + 1])) rows.push(cells(lines[++i]));
      out.push({ kind: 'table', head, rows });
      continue;
    }
    const h = slack ? null : HEADING.exec(trimmed) ?? BOLD_LINE.exec(trimmed);
    if (h) { flush(); out.push({ kind: 'h', parts: inline(h[1]) }); continue; }
    const b = BULLET.exec(line), n = b ? null : NUMBER.exec(line);
    if (b || n) {
      flush();
      const kind = b ? 'ul' : 'ol', prev = out[out.length - 1];
      const item = inline((b ?? n)![1]);
      if (prev && prev.kind === kind) prev.items.push(item);
      else out.push({ kind, items: [item] });
      continue;
    }
    const prev = out[out.length - 1];
    if (!para.length && prev && (prev.kind === 'ul' || prev.kind === 'ol') && /^\s{2,}\S/.test(line)) {
      prev.items[prev.items.length - 1].push({ kind: 'text', text: ' ' + trimmed });
      continue;
    }
    para.push(trimmed);
  }
  flush();
  return out;
}
