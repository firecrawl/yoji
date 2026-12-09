// References in agent chat text become links: GitHub PRs (#123, repo#123, owner/repo#123), commit SHAs, Capy thread,
// Captain and issue codes (ORB-47, LUM-7302; resolved when opened, see capyLinks) and bare URLs. Only plain text runs change, so code spans, code blocks and existing links stay as written.
// `home` is the repo a bare #123 or SHA links to when the message names none, and its owner is the one repo#123 and a
// bare owner/repo mention assume. Without it those stay plain text. Each app passes its own (the Mac's comes from the extensions).
import type { Block, Inline } from './markdown';
import { capyCodeUrl } from './capyLinks';

const REF = /(https?:\/\/[^\s<>]+[^\s<>.,;:!?'")\]])|(?<![\w/.-])([A-Za-z0-9][\w-]*\/)?([A-Za-z][\w.-]*)?#(\d+)(?![\w-])|(?<![\w/#-])([0-9a-f]{7,40})(?![\w-])|(?<![\w/-])([A-Z][A-Z0-9]{1,9}-\d+)(?![\w-])/g;
const NOT_THREADS = new Set(['YJ', 'UTF', 'ISO', 'RFC', 'SHA', 'ADR', 'CVE', 'PEP', 'GPT', 'HTTP', 'TLS', 'AES', 'RSA', 'ECMA', 'WCAG', 'COVID', 'MP', 'ES']);
const REPO = /github\.com\/([\w-]+\/[\w.-]+?)(?:\.git)?(?=[/\s)#?]|$)|(?<![\w/.-])([\w-]+\/[\w.-]+)#\d+|`([\w-]+\/[\w.-]+)`/g;

const ownerOf = (home: string | undefined): string | undefined => home?.split('/')[0];

/** Every repo the message names, with where it's named, so a bare #123 can use the nearest one. */
function reposIn(text: string, home?: string): { at: number; repo: string }[] {
  const named = [...text.matchAll(REPO)].map((m) => ({ at: m.index!, repo: (m[1] ?? m[2] ?? m[3])! }));
  const owner = ownerOf(home);
  if (!owner) return named;
  const mention = new RegExp(String.raw`(?<![\w/.-])(${owner.replace(/[.-]/g, '\\$&')}\/[\w.-]*\w)`, 'g');
  return [...named, ...[...text.matchAll(mention)].map((m) => ({ at: m.index!, repo: m[1]! }))].sort((a, b) => a.at - b.at);
}

/** A text run split into text and links; at is where the run starts in the whole message. */
function linkText(text: string, at: number, repos: { at: number; repo: string }[], home?: string): Inline[] {
  const near = (i: number) => repos.reduce<{ at: number; repo: string } | null>((best, r) => (!best || Math.abs(r.at - i) < Math.abs(best.at - i) ? r : best), null)?.repo ?? home;
  const owner = ownerOf(home);
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(REF)) {
    const [t, url, prOwner, repo, pr, sha, code] = m;
    const i = m.index!;
    const target = pr && (prOwner ? prOwner + (repo ?? '') : repo ? owner && `${owner}/${repo}` : near(at + i));
    const base = sha && /\d/.test(sha) && /[a-f]/.test(sha) ? near(at + i) : undefined;
    const href = url ? url
      : pr ? (target ? `https://github.com/${target}/pull/${pr}` : null)
      : base ? `https://github.com/${base}/commit/${sha}`
      : code && !NOT_THREADS.has(code.split('-')[0]!) ? capyCodeUrl(code)
      : null;
    if (!href || (prOwner && !repo)) continue;
    if (i > last) out.push({ kind: 'text', text: text.slice(last, i) });
    out.push({ kind: 'link', text: t, url: href });
    last = i + t.length;
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) });
  return out;
}

/** Inline runs from `text` with references in their plain text turned into links (see the top of this file). */
export function inlineRefs(list: Inline[], text: string, home?: string, repos = reposIn(text, home)): Inline[] {
  return list.flatMap((p) => (p.kind === 'text' ? linkText(p.text, Math.max(0, text.indexOf(p.text)), repos, home) : [p]));
}

/** A message's blocks with references in their plain text turned into links (see the top of this file). */
export function withRefs(blocks: Block[], text: string, home?: string): Block[] {
  const repos = reposIn(text, home);
  const parts = (list: Inline[]): Inline[] => inlineRefs(list, text, home, repos);
  const walk = (list: Block[]): Block[] =>
    list.map((b) =>
      b.kind === 'p' || b.kind === 'h' ? { ...b, parts: parts(b.parts) }
      : b.kind === 'ul' || b.kind === 'ol' ? { ...b, items: b.items.map(parts) }
      : b.kind === 'table' ? { ...b, head: b.head.map(parts), rows: b.rows.map((r) => r.map(parts)) }
      : b.kind === 'quote' ? { ...b, blocks: walk(b.blocks) }
      : b,
    );
  return walk(blocks);
}
