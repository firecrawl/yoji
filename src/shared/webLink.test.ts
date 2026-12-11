import { describe, expect, it } from 'vitest';
import { linkHref, linkPreview } from './webLink';

describe('a typed link', () => {
  it('takes http(s), mailto and bare domains, and nothing else', () => {
    expect(linkHref('example.com/brief')).toBe('https://example.com/brief');
    expect(linkHref('http://example.com')).toBe('http://example.com');
    expect(linkHref('not a link')).toBeNull();
    expect(linkHref('javascript:alert(1)')).toBeNull();
  });

  it('previews as host and path, without the scheme, www or a lone slash', () => {
    expect(linkPreview('https://www.example.com/')).toBe('example.com');
    expect(linkPreview('https://example.com/brief?v=2#top')).toBe('example.com/brief?v=2#top');
    expect(linkPreview('mailto:mara@example.com')).toBe('mara@example.com');
  });
});
