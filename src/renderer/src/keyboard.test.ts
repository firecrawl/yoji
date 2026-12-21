import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { commands, ui, layer, hovered, setUI, settings, closeTop, found } = vi.hoisted(() => ({
  hovered: { current: [] as { dataset: Record<string, string> }[] },
  setUI: vi.fn(),
  closeTop: vi.fn(),
  settings: { openSettings: vi.fn(), toggleSidebar: vi.fn(), toggleFlight: vi.fn() },
  commands: Object.fromEntries([
    'openAgents', 'addToBlock', 'boardStep', 'clearPicks', 'copyId', 'delSel', 'goPage', 'goToday', 'moveSel', 'openCmdk', 'openFilters', 'openQuick', 'openSel', 'pick', 'pickAll', 'pickSubtaskDate', 'removeFromCalendar', 'renameSel', 'renameSubtask', 'shiftView', 'showKeys', 'toggleDone', 'toggleLayout', 'togglePick', 'setCalView', 'undo',
  ].map((name) => [name, vi.fn()])),
  ui: { page: 'cal', flight: false, layers: [], sel: null as null | { kind: string; id: string }, picked: [] as string[], peek: null, editing: null },
  layer: { current: null as { kind: string } | null },
  found: { current: null as string | null },
}));

vi.mock('./actions', () => commands);
vi.mock('./store', () => ({
  getUI: () => ui,
  topLayer: () => layer.current,
  layerOpen: () => !!layer.current,
  closeTop,
  setUI,
  ...settings,
}));

import { agentToggled } from './agentDismiss';
import { installKeyboard } from './keyboard';

const handlers = new Map<string, (event: unknown) => void>();
let cleanup: () => void;

function press(key: string, options: Record<string, unknown> = {}) {
  const event = {
    key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false,
    repeat: false, defaultPrevented: false, isComposing: false,
    target: { closest: () => null }, preventDefault: vi.fn(), ...options,
  };
  handlers.get('keydown')!(event);
  return event;
}

beforeEach(() => {
  vi.clearAllMocks();
  ui.page = 'cal';
  ui.flight = false;
  ui.flightOffered = true;
  layer.current = null;
  found.current = null;
  ui.sel = null;
  hovered.current = [];
  vi.stubGlobal('document', {
    addEventListener: (type: string, fn: (event: unknown) => void) => handlers.set(type, fn),
    removeEventListener: (type: string) => handlers.delete(type),
    querySelectorAll: () => hovered.current,
    querySelector: (selector: string) => (found.current && selector.split(', ').includes(found.current) ? {} : null),
  });
  cleanup = installKeyboard();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('calendar deletion shortcuts', () => {
  it.each(['Backspace', 'Delete'])('removes the calendar selection with %s', (key) => {
    const event = press(key);
    expect(commands.removeFromCalendar).toHaveBeenCalledOnce();
    expect(commands.delSel).not.toHaveBeenCalled();
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });

  it('preserves command-backspace as explicit deletion', () => {
    press('Backspace', { metaKey: true });
    expect(commands.delSel).toHaveBeenCalledOnce();
    expect(commands.removeFromCalendar).not.toHaveBeenCalled();
  });

  it('does not delete from the task list with plain backspace', () => {
    ui.page = 'tasks';
    press('Backspace');
    expect(commands.removeFromCalendar).not.toHaveBeenCalled();
    expect(commands.delSel).not.toHaveBeenCalled();
  });

  it.each(['input', 'textarea', 'select', '[contenteditable]', '[role="combobox"]'])('does not delete while editing %s', (field) => {
    press('Backspace', { target: { closest: (selector: string) => selector.split(',').includes(field) } });
    expect(commands.removeFromCalendar).not.toHaveBeenCalled();
  });

  it('does not delete behind a modal picker', () => {
    layer.current = { kind: 'modal' };
    press('Backspace');
    expect(commands.removeFromCalendar).not.toHaveBeenCalled();
  });

  it.each([{ repeat: true }, { defaultPrevented: true }, { isComposing: true }, { altKey: true }, { shiftKey: true }])('ignores protected keyboard input %j', (options) => {
    press('Backspace', options);
    expect(commands.removeFromCalendar).not.toHaveBeenCalled();
  });
});

describe('calendar paging keys', () => {
  it.each([['ArrowLeft', -1], ['ArrowRight', 1]] as const)('pages the calendar with %s, like the arrow buttons', (key, n) => {
    const event = press(key);
    expect(commands.shiftView).toHaveBeenCalledExactlyOnceWith(n);
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });

  it('pages from a focused tab, since the tab strip passes ← and → on to the calendar', () => {
    press('ArrowRight', { target: { closest: (selector: string) => (selector.includes('.tabs-strip') ? {} : null) } });
    expect(commands.shiftView).toHaveBeenCalledExactlyOnceWith(1);
  });

  it.each(['input', 'textarea', '[contenteditable]', '[role="combobox"]'])('leaves the keys to a focused %s', (field) => {
    press('ArrowLeft', { target: { closest: (selector: string) => selector.split(',').includes(field) } });
    expect(commands.shiftView).not.toHaveBeenCalled();
  });

  it.each(['popover', 'modal'])('leaves the keys to an open %s (menus, pickers and the session editor)', (kind) => {
    layer.current = { kind };
    const event = press('ArrowRight');
    expect(commands.shiftView).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it.each(['.xev-pop', '#cal-card:focus-within'])('leaves the keys to %s', (selector) => {
    found.current = selector;
    press('ArrowLeft');
    expect(commands.shiftView).not.toHaveBeenCalled();
  });

  it.each(['moving', 'lift', 'ghost', 'pill'] as const)('does not page in the middle of a drag (%s)', (key) => {
    (ui as Record<string, unknown>)[key] = 'x';
    press('ArrowLeft');
    (ui as Record<string, unknown>)[key] = null;
    expect(commands.shiftView).not.toHaveBeenCalled();
  });

  it.each([{ metaKey: true }, { altKey: true }, { ctrlKey: true }])('leaves modified arrows alone %j', (options) => {
    press('ArrowRight', options);
    expect(commands.shiftView).not.toHaveBeenCalled();
  });

  it('keeps T for today', () => {
    press('t');
    expect(commands.goToday).toHaveBeenCalledOnce();
  });
});

describe('sidebar shortcut', () => {
  it('toggles the sidebar with command-backslash, even from a text field', () => {
    const event = press('\\', { metaKey: true, target: { closest: () => ({}) } });
    expect(settings.toggleSidebar).toHaveBeenCalledOnce();
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });

  it('leaves a plain or shifted backslash alone', () => {
    press('\\');
    press('|', { metaKey: true, shiftKey: true });
    expect(settings.toggleSidebar).not.toHaveBeenCalled();
  });
});

describe('yoji Agent shortcut', () => {
  const layers = ui.layers as unknown as { kind: string }[];

  it.each([{ metaKey: true }, { ctrlKey: true }])('toggles the Agent panel with %o-J, even from a text field', (mod) => {
    const event = press('j', { ...mod, target: { closest: () => ({}) } });
    expect(setUI).toHaveBeenCalledExactlyOnceWith(agentToggled);
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });

  it('closes an open dialog first', () => {
    layers.push({ kind: 'modal' });
    try {
      press('J', { metaKey: true });
      expect(closeTop).toHaveBeenCalledOnce();
      expect(setUI).toHaveBeenCalledExactlyOnceWith(agentToggled);
    } finally {
      layers.length = 0;
    }
  });

  it('leaves a plain J and shift-command-J alone', () => {
    press('j');
    press('J', { metaKey: true, shiftKey: true });
    expect(setUI).not.toHaveBeenCalledWith(agentToggled);
  });
});

describe('hover targeting', () => {
  it('points single-key commands at the hovered task', () => {
    ui.page = 'tasks';
    hovered.current = [{ dataset: { task: 't1' } }];
    press('s');
    expect(setUI).toHaveBeenCalledWith({ sel: { kind: 'task', id: 't1' } });
    expect(commands.pick).toHaveBeenCalledWith('status');
  });

  it('uses the innermost hovered element, such as a session block', () => {
    hovered.current = [{ dataset: { task: 'outer' } }, { dataset: { block: 'b1' } }];
    press('Backspace');
    expect(setUI).toHaveBeenCalledWith({ sel: { kind: 'block', id: 'b1' } });
    expect(commands.removeFromCalendar).toHaveBeenCalledOnce();
  });

  it('keeps the current selection when nothing is hovered', () => {
    ui.sel = { kind: 'task', id: 'kept' };
    press('p');
    expect(setUI).not.toHaveBeenCalled();
    expect(commands.pick).toHaveBeenCalledWith('prio');
  });

  it('points S at the hovered task row over the selected one', () => {
    ui.page = 'home';
    ui.sel = { kind: 'task', id: 'selected' };
    hovered.current = [{ dataset: { task: 'hovered' } }];
    press('s');
    expect(setUI).toHaveBeenCalledWith({ sel: { kind: 'task', id: 'hovered' } });
    expect(commands.pick).toHaveBeenCalledWith('status');
  });

  it('leaves S on the selected row when no row is hovered', () => {
    ui.page = 'tasks';
    ui.sel = { kind: 'task', id: 'selected' };
    press('s');
    expect(setUI).not.toHaveBeenCalled();
    expect(commands.pick).toHaveBeenCalledWith('status');
  });

  it.each([
    ['an input', { closest: () => ({}) }],
    ['an editor', { isContentEditable: true, closest: () => null }],
  ])('never fires S while typing in %s, even with a row hovered', (_, target) => {
    ui.page = 'tasks';
    ui.sel = { kind: 'task', id: 'selected' };
    hovered.current = [{ dataset: { task: 'hovered' } }];
    const event = press('s', { target });
    expect(setUI).not.toHaveBeenCalled();
    expect(commands.pick).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('ignores hover for navigation keys', () => {
    hovered.current = [{ dataset: { task: 't1' } }];
    press('j');
    expect(setUI).not.toHaveBeenCalled();
  });
});

describe('calendar view keys', () => {
  it('switches Day, Week and Month with D, W and M on the calendar', () => {
    press('d');
    press('w');
    press('m');
    expect(commands.setCalView.mock.calls).toEqual([['day'], ['week'], ['month']]);
    expect(commands.toggleDone).not.toHaveBeenCalled();
  });

  it('leaves D alone on a hovered task (done is S then D)', () => {
    ui.page = 'tasks';
    hovered.current = [{ dataset: { task: 't1' } }];
    press('d');
    expect(commands.toggleDone).not.toHaveBeenCalled();
    expect(commands.setCalView).not.toHaveBeenCalled();
  });
});

describe('settings tab', () => {
  beforeEach(() => {
    ui.page = 'settings';
  });

  it.each(['settings', 'cal'])('opens or focuses the Settings tab with command-comma from %s', (page) => {
    ui.page = page;
    const event = press(',', { metaKey: true });
    expect(settings.openSettings).toHaveBeenCalledOnce();
    expect(settings.openSettings).toHaveBeenCalledWith();
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });

  it('keeps the tab open on Escape, which closes an open menu or leaves a field first', () => {
    press('Escape');
    expect(closeTop).not.toHaveBeenCalled();
    layer.current = { kind: 'modal' };
    press('Escape');
    expect(closeTop).toHaveBeenCalledOnce();
    layer.current = null;
    const blur = vi.fn();
    press('Escape', { target: { closest: () => ({}), blur } });
    expect(blur).toHaveBeenCalledOnce();
    expect(settings.openSettings).not.toHaveBeenCalled();
  });

  it.each(['j', 'k', 'c', 'd', 'w', 'm', 's', 'x', 't', '?', 'Enter', 'ArrowLeft', 'Backspace', ' '])('ignores the app shortcut %s', (key) => {
    ui.sel = { kind: 'task', id: 't1' };
    hovered.current = [{ dataset: { task: 't1' } }];
    press(key);
    for (const command of Object.values(commands)) expect(command).not.toHaveBeenCalled();
    expect(setUI).not.toHaveBeenCalled();
  });

  it.each(['a', 'b', '.', 'Backspace'])('ignores command-%s', (key) => {
    press(key, { metaKey: true });
    for (const command of Object.values(commands)) expect(command).not.toHaveBeenCalled();
  });

  it('still opens the command menu and undoes', () => {
    press('k', { metaKey: true });
    press('z', { metaKey: true });
    expect(commands.openCmdk).toHaveBeenCalledOnce();
    expect(commands.undo).toHaveBeenCalledOnce();
  });

  it('ignores go-to sequences', () => {
    press('g');
    press('i');
    press('c');
    expect(commands.goPage).not.toHaveBeenCalled();
    expect(commands.openQuick).not.toHaveBeenCalled();
  });
});

describe('agents keys', () => {
  it('opens Agents with A when no calendar session is selected or hovered', () => {
    const event = press('a');
    ui.page = 'tasks';
    ui.sel = { kind: 'task', id: 't1' };
    press('a');
    expect(commands.openAgents).toHaveBeenCalledTimes(2);
    expect(commands.addToBlock).not.toHaveBeenCalled();
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });

  it('still adds tasks to the selected calendar session with A', () => {
    ui.sel = { kind: 'block', id: 'b1' };
    press('a');
    expect(commands.addToBlock).toHaveBeenCalledOnce();
    expect(commands.openAgents).not.toHaveBeenCalled();
  });

  it('targets a hovered session before A runs, so A adds to it', () => {
    hovered.current = [{ dataset: { block: 'b1' } }];
    setUI.mockImplementation((patch: { sel?: typeof ui.sel }) => void (ui.sel = patch.sel ?? ui.sel));
    press('a');
    expect(setUI).toHaveBeenCalledWith({ sel: { kind: 'block', id: 'b1' } });
    expect(commands.addToBlock).toHaveBeenCalledOnce();
    setUI.mockReset();
  });

  it('always goes to Agents with G then A', () => {
    ui.sel = { kind: 'block', id: 'b1' };
    press('g');
    press('a');
    expect(commands.openAgents).toHaveBeenCalledOnce();
    expect(commands.addToBlock).not.toHaveBeenCalled();
  });

  it('ignores A while typing or in settings', () => {
    press('a', { target: { closest: () => ({}) } });
    ui.page = 'settings';
    press('a');
    expect(commands.openAgents).not.toHaveBeenCalled();
  });
});

describe('In flight docked beside the chat', () => {
  beforeEach(() => {
    ui.flight = true;
    ui.page = 'agents';
  });

  it('leaves In flight open on Escape, which blurs the composer as it does anywhere else', () => {
    const blur = vi.fn();
    const event = press('Escape', { target: { closest: () => ({}), blur } });
    expect(settings.toggleFlight).not.toHaveBeenCalled();
    expect(blur).toHaveBeenCalledOnce();
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });

  it('closes an open menu on Escape and leaves In flight open', () => {
    layer.current = { kind: 'modal' };
    press('Escape');
    expect(closeTop).toHaveBeenCalledOnce();
    expect(settings.toggleFlight).not.toHaveBeenCalled();
  });
});

describe('In flight key', () => {
  it('toggles In flight with F, each press, on any page', () => {
    for (const page of ['cal', 'tasks', 'agents', 'inbox']) {
      ui.page = page;
      const event = press('f');
      expect(event.preventDefault).toHaveBeenCalledOnce();
    }
    expect(settings.toggleFlight).toHaveBeenCalledTimes(4);
    expect(commands.openFilters).not.toHaveBeenCalled();
  });

  it('still toggles with Caps Lock on, where F arrives without Shift', () => {
    press('F');
    expect(settings.toggleFlight).toHaveBeenCalledOnce();
    expect(commands.openFilters).not.toHaveBeenCalled();
  });

  it('opens the Tasks filter menu with shift-F instead', () => {
    ui.page = 'tasks';
    press('F', { shiftKey: true });
    expect(commands.openFilters).toHaveBeenCalledOnce();
    expect(settings.toggleFlight).not.toHaveBeenCalled();
  });

  it.each(['input', 'textarea', 'select', '[contenteditable]', '[role="combobox"]'])('types F into %s instead', (field) => {
    const event = press('f', { target: { closest: (selector: string) => selector.split(',').includes(field) } });
    expect(settings.toggleFlight).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('types F into a contenteditable composer', () => {
    press('f', { target: { isContentEditable: true, closest: () => null } });
    expect(settings.toggleFlight).not.toHaveBeenCalled();
  });

  it('leaves F to the command palette or any other dialog', () => {
    layer.current = { kind: 'modal' };
    press('f');
    expect(settings.toggleFlight).not.toHaveBeenCalled();
  });

  it.each([{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { repeat: true }, { isComposing: true }, { defaultPrevented: true }])('ignores F with %j', (options) => {
    press('f', options);
    press('F', { shiftKey: true, ...options });
    expect(settings.toggleFlight).not.toHaveBeenCalled();
    expect(commands.openFilters).not.toHaveBeenCalled();
  });
});

describe('keys on picked rows', () => {
  beforeEach(() => {
    ui.page = 'tasks';
    ui.picked = ['t1', 't2', 't1:0'];
  });
  afterEach(() => {
    ui.picked = [];
  });

  it('opens every property for the picks, whether or not the bulk bar shows it', () => {
    const keys: [string, Record<string, unknown>, string][] = [
      ['s', {}, 'status'],
      ['D', { shiftKey: true }, 'when'],
      ['h', {}, 'when'],
      ['o', {}, 'owner'],
      ['p', {}, 'prio'],
      ['l', {}, 'tags'],
      ['P', { shiftKey: true }, 'project'],
    ];
    for (const [key, mods, kind] of keys) {
      commands.pick.mockClear();
      press(key, mods);
      expect(commands.pick, key).toHaveBeenCalledWith(kind);
    }
  });

  it('deletes and copies the picks, and Escape clears them', () => {
    press('Backspace', { metaKey: true });
    expect(commands.delSel).toHaveBeenCalledOnce();
    press('.', { metaKey: true });
    press('.', { metaKey: true, shiftKey: true });
    expect(commands.copyId.mock.calls).toEqual([[false], [true]]);
    press('Escape');
    expect(commands.clearPicks).toHaveBeenCalledOnce();
  });
});
