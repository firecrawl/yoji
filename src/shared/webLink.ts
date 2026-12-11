// A web link from what someone typed or pasted, and the short form a row shows it in.

/** An http(s) or mailto link from what someone typed; bare domains get https. */
export function linkHref(input: string): string | null {
  const value = input.trim();
  if (!value) return null;
  if (/^(https?:\/\/|mailto:)/i.test(value)) return value;
  if (/^localhost(:\d+)?(\/\S*)?$/.test(value)) return `http://${value}`;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(value)) return `https://${value}`;
  return null;
}

/** A link as a row previews it: host and path, without the scheme, www, or a lone trailing slash. */
export function linkPreview(href: string): string {
  try {
    const u = new URL(href);
    if (u.protocol === 'mailto:') return u.pathname;
    const path = u.pathname === '/' ? '' : u.pathname;
    return `${u.host.replace(/^www\./, '')}${path}${u.search}${u.hash}`;
  } catch {
    return href;
  }
}
