// yoji's design tokens in one place: the Mac app's CSS variables (src/renderer/src/styles.css) and the phone
// palette and sizes (mobile/src/theme.ts and its screens' styles), for anything drawn outside the two apps, such as
// the Yoji Post screens. tokens.test.ts keeps these values in step with both sources.

export const color = {
  accent: '#FF6FFF',
  mac: {
    dark: {
      bg: 'oklch(14.66% .0015 286.15)',
      panel: 'oklch(18.59% .0017 286.15)',
      card: 'oklch(20.77% .0018 286.15)',
      'card-hover': 'oklch(23.34% .0019 286.15)',
      popover: 'oklch(24.31% .0019 286.15)',
      muted: 'oklch(33.05% .0023 286.15)',
      text: 'oklch(97.02% .0006 286.15)',
      'text-2': '#8E8E91',
      'text-3': '#636366',
      icon: '#6E6E72',
      b1: 'oklch(100% 0 0/.08)',
      b2: 'oklch(100% 0 0/.12)',
      sec: 'oklch(100% 0 0/.08)',
      section: 'oklch(100% 0 0/.035)',
      hair: 'oklch(100% 0 0/.06)',
      acc: '#FF6FFF',
      'acc-fill': '#E44DE4',
      'on-acc': '#FFFFFF',
      'on-warn': '#141416',
      red: 'oklch(64% .19 25)',
      orange: 'oklch(74% .15 55)',
      yellow: 'oklch(85% .14 95)',
      green: 'oklch(70% .15 155)',
      purple: 'oklch(62% .17 295)',
      blue: 'oklch(68% .15 250)',
    },
    light: {
      bg: '#f5f5f4',
      panel: '#fcfcfb',
      card: '#fff',
      'card-hover': '#f8f8f7',
      popover: '#fff',
      muted: 'oklch(89.5% .003 90)',
      text: 'oklch(23.5% .003 90)',
      'text-2': 'oklch(46.5% .005 90)',
      'text-3': 'oklch(59.5% .005 90)',
      b1: 'oklch(0% 0 0/.085)',
      b2: 'oklch(0% 0 0/.12)',
      sec: 'oklch(0% 0 0/.055)',
      section: 'oklch(0% 0 0/.03)',
      hair: 'oklch(0% 0 0/.065)',
      acc: '#E44DE4',
      'acc-ink': '#B32FB4',
      'on-warn': '#FFFFFF',
      red: 'oklch(58% .19 25)',
      orange: 'oklch(66% .16 52)',
      yellow: 'oklch(72% .15 80)',
      green: 'oklch(60% .14 155)',
      purple: 'oklch(56% .18 295)',
      blue: 'oklch(58% .15 252)',
    },
  },
  phone: {
    dark: {
      bg: '#0A0A0B',
      panel: '#131314',
      card: '#181819',
      raised: '#202021',
      muted: '#353537',
      text: '#F5F5F5',
      text2: '#8E8E91',
      text3: '#636366',
      chipText: '#A1A1A6',
      icon: '#6E6E72',
      line: 'rgba(255,255,255,0.08)',
      line2: 'rgba(255,255,255,0.12)',
      fill: 'rgba(255,255,255,0.06)',
      fill2: 'rgba(255,255,255,0.10)',
      sel: 'rgba(255,111,255,0.12)',
      acc: '#FF6FFF',
      accInk: '#FF6FFF',
      accSoft: 'rgba(255,111,255,0.16)',
      accFill: '#E44DE4',
      onAcc: '#FFFFFF',
      onWarn: '#141416',
      red: '#E9504D',
      orange: '#F28E42',
      yellow: '#EACC56',
      green: '#3BB974',
      purple: '#8F6CE0',
      blue: '#449DF0',
    },
    light: {
      bg: '#FFFFFF',
      panel: '#F7F7F8',
      card: '#FFFFFF',
      raised: '#FFFFFF',
      muted: '#E4E4E7',
      text: '#1B1B1F',
      text2: '#6B6F76',
      text3: '#9A9CA3',
      chipText: '#4F535B',
      icon: '#8A8F98',
      line: 'rgba(0,0,0,0.07)',
      line2: 'rgba(0,0,0,0.11)',
      fill: 'rgba(0,0,0,0.04)',
      fill2: 'rgba(0,0,0,0.07)',
      sel: 'rgba(230,60,230,0.10)',
      acc: '#E44DE4',
      accInk: '#B32FB4',
      accSoft: 'rgba(228,77,228,0.13)',
      accFill: '#E44DE4',
      onAcc: '#FFFFFF',
      onWarn: '#FFFFFF',
      red: '#D73337',
      orange: '#D36C00',
      yellow: '#C79300',
      green: '#009351',
      purple: '#7C54CD',
      blue: '#0076D3',
    },
  },
} as const;

export const type = {
  mac: {
    sans: '"Inter",ui-sans-serif,system-ui,-apple-system,sans-serif',
    mono: '"Geist Mono",ui-monospace,"SF Mono",Menlo,monospace',
    body: { size: 13, lineHeight: 1.4, weight: 450, tracking: '-.01em' },
    nav: { size: 13, weight: 500 },
    brand: { size: 14, weight: 560, tracking: '-.02em' },
    section: { size: 12, weight: 500 },
    kbd: { size: 11, weight: 500 },
  },
  /**
   * The phone's type, in points: each role is the fontSize, lineHeight, fontWeight and letterSpacing of one StyleSheet
   * style in mobile/src (tokens.test.ts names the file and style behind each and checks them), plus the iOS system
   * text the native bars draw (large and nav titles, tab labels, the search field and the segmented control).
   */
  phone: {
    sans: '-apple-system,"SF Pro Text","SF Pro Display",system-ui,sans-serif',
    mono: 'Menlo,ui-monospace,monospace',
    largeTitle: { size: 34, weight: 700, tracking: 0.4 },
    navTitle: { size: 17, weight: 600 },
    tab: { size: 10, weight: 500 },
    search: { size: 17 },
    segment: { size: 13, weight: 600 },
    section: { size: 14, weight: 600 },
    rowTitle: { size: 16, tracking: -0.2 },
    rowLine: { size: 14, lineHeight: 19 },
    rowTime: { size: 13 },
    archTitle: { size: 15, weight: 500 },
    archSub: { size: 12.5 },
    faceBadge: { size: 11, lineHeight: 13, weight: 700 },
    inboxAuthor: { size: 15, tracking: -0.2 },
    inboxTitle: { size: 15, lineHeight: 20, tracking: -0.2 },
    inboxContext: { size: 13 },
    projectSection: { size: 13, weight: 500 },
    projectName: { size: 16 },
    projectOverdue: { size: 15 },
    groupName: { size: 14, weight: 600, tracking: -0.1 },
    groupCount: { size: 13 },
    taskTitle: { size: 15, lineHeight: 20, tracking: -0.1 },
    chip: { size: 12, lineHeight: 15, weight: 500 },
    subtask: { size: 14, lineHeight: 18 },
    subtaskChip: { size: 12, lineHeight: 15, weight: 500 },
    chat: { size: 16, lineHeight: 22 },
    chatBreak: { size: 13 },
    agentLine: { size: 13.5, lineHeight: 19 },
    waiting: { size: 15 },
    composer: { size: 16, lineHeight: 21 },
    worked: { size: 13.5, lineHeight: 20 },
    audioName: { size: 11, lineHeight: 13, weight: 500 },
    audioTime: { size: 12 },
    videoName: { size: 12, weight: 500 },
    calTitle: { size: 20, weight: 700, tracking: -0.4 },
    calToday: { size: 12, lineHeight: 14, weight: 600, tracking: -0.4 },
    weekday: { size: 11, weight: 500 },
    dayNumber: { size: 17, lineHeight: 20, weight: 400, tracking: -0.4 },
    allDayLabel: { size: 10 },
    allDayChip: { size: 11, weight: 600 },
    hour: { size: 10.5 },
    nowLabel: { size: 10, weight: 700 },
    blockTitle: { size: 12, lineHeight: 15, weight: 600 },
    blockMeta: { size: 11, lineHeight: 14 },
    blockTask: { size: 11, lineHeight: 14 },
    eventTitle: { size: 12, lineHeight: 15, weight: 500 },
  },
} as const;

export interface TypeRole {
  size: number;
  lineHeight?: number;
  weight?: number;
  tracking?: number;
}

/** The phone type roles as CSS custom properties for a web replica: `--chat` is the size, `--chat-lh`, `--chat-w` and `--chat-ls` the rest, where set. */
export function typeVars(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(type.phone)) {
    if (typeof v === 'string') continue;
    const r: TypeRole = v;
    out['--' + k] = r.size + 'px';
    if (r.lineHeight !== undefined) out['--' + k + '-lh'] = r.lineHeight + 'px';
    if (r.weight !== undefined) out['--' + k + '-w'] = String(r.weight);
    if (r.tracking !== undefined) out['--' + k + '-ls'] = r.tracking + 'px';
  }
  return out;
}

/** A count on solid pink (acc-fill, on-acc): a pill as tall as it is round, at least as wide as it is tall, with tabular figures. */
export const badge = {
  mac: { height: 16, size: 10, weight: 650 },
  phone: { height: 18, size: 11, weight: 700 },
} as const;

export const radius = {
  mac: { xs: 4, sm: 5, md: 6, nav: 7, lg: 8, row: 8, card: 12, pill: 999 },
  phone: { row: 10, chip: 11, card: 12, sheet: 16, bubble: 16, composer: 22, audio: 24, avatarRatio: 0.25 },
} as const;

export const space = {
  mac: { sidebar: 236, sideTop: 42, row: 40, rowCompact: 33, hour: 52, gutter: 58 },
  phone: { width: 390, height: 844, statusBar: 54, navBar: 54, tabBar: 83, gutter: 16, rowInset: 20, avatar: 36, calendarHour: 50, calendarGutter: 48 },
} as const;

export const shadow = {
  mac: {
    card: '0 1px 2px oklch(0% 0 0/.18)',
    lift: '0 6px 18px oklch(0% 0 0/.35)',
    overlay: '0 3px 8px oklch(0% 0 0/.13),0 2px 5px oklch(0% 0 0/.13),0 1px 1px oklch(0% 0 0/.13)',
    pop: '0 16px 40px oklch(0% 0 0/.38),0 3px 8px oklch(0% 0 0/.18),0 1px 1px oklch(0% 0 0/.13)',
    toast: '0 1px 2px #0003,0 8px 24px #0005',
  },
  phone: {
    jump: '0 2px 10px rgba(0,0,0,0.18)',
    glass: '0 8px 24px rgba(0,0,0,0.35)',
  },
} as const;

/** One platform's colours as CSS custom properties, for a web replica: `--text-2` on Mac, `--text2` on the phone. */
export function cssVars(platform: 'mac' | 'phone', scheme: 'dark' | 'light' = 'dark'): Record<string, string> {
  return Object.fromEntries(Object.entries(color[platform][scheme]).map(([k, v]) => ['--' + k, v]));
}
