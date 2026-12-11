// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { rowClick, type RowPress } from './rowClick';

const row = document.createElement('div');
row.className = 'row';
row.innerHTML = `<span class="pk"><i></i></span><span class="pr" data-act="prio"><svg></svg></span><span class="id">YJ-4</span><span data-act="status"><svg></svg></span>
<span class="tcell"><span class="ti">Fix sync <a class="lchip" href="https://example.com">example.com</a></span><button class="subc fold">1/3</button><span class="gap"></span></span>
<span class="meta"><span class="pj" data-act="project">Web</span><span class="when" data-act="when">Today</span><span class="owner" data-act="owner"><i></i></span></span><span class="blank"></span>`;
document.body.append(row);
const $ = (sel: string) => row.querySelector(sel)!;
const click = (target: Element, more: Partial<RowPress> = {}): RowPress => ({ metaKey: false, ctrlKey: false, shiftKey: false, button: 0, clientX: 10, clientY: 10, target, ...more });
const at = { x: 10, y: 10 };

describe('which clicks open a task row', () => {
  it.each(['.blank', '.ti', '.id', '.meta', '.tcell .gap', '.row'])('opens on %s', (sel) => {
    expect(rowClick(click(sel === '.row' ? row : $(sel)), at)).toBe('open');
  });

  it.each(['.pk i', '[data-act="prio"] svg', '[data-act="status"]', '.subc', '.pj', '.when', '.owner i', '.lchip'])('leaves %s to its own action', (sel) => {
    expect(rowClick(click($(sel)), at)).toBe('none');
  });

  it('picks with ⌘ or Ctrl and picks a range with ⇧, anywhere outside a control', () => {
    expect(rowClick(click($('.ti'), { metaKey: true }), at)).toBe('toggle');
    expect(rowClick(click($('.blank'), { ctrlKey: true }), at)).toBe('toggle');
    expect(rowClick(click($('.id'), { shiftKey: true }), at)).toBe('range');
    expect(rowClick(click($('.pj'), { metaKey: true }), at)).toBe('none');
  });

  it('ignores a press that dragged, a click that ends with text selected, and other buttons', () => {
    expect(rowClick(click($('.ti'), { clientX: 30 }), at)).toBe('none');
    expect(rowClick(click($('.ti'), { clientX: 13 }), at)).toBe('open');
    expect(rowClick(click($('.ti')), at, 'Fix sync')).toBe('none');
    expect(rowClick(click($('.ti'), { button: 1 }), at)).toBe('none');
  });
});
