// The profile menu above the sidebar's profile button: Settings, the keyboard shortcuts and Switch account, which turns
// the menu into this Mac's accounts (⌃1–⌃9 switch between them), Add account and signing out of the account in use.
import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { accountLabel } from '../../../shared/accounts';
import { AccountFace, AccountLine, askAddAccount, askSignOut, switchTo } from '../accounts';
import { useConfig } from '../config';
import { showKeys } from '../actions';
import { I } from '../icons';
import { accountChord, inElectron, keyCap } from '../platform';
import { closeTop, openSettings } from '../store';
import { RowEnd } from './Submenu';
import { useT } from '../../../shared/i18n/react';

interface Item {
  key: string;
  sec: number;
  label: ReactNode;
  icon: ReactNode;
  keys?: string[];
  on?: boolean;
  cls?: string;
  /** Shows the accounts in place of the menu, rather than running and closing. */
  opens?: boolean;
  run: () => void;
}

const signOutIcon = (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <path d="M5.5 2.5H3.5a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h2M9 4.5 11.5 7 9 9.5M11.3 7H5.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const switchIcon = (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <path d="M2.5 4.5h8.5M8.8 2.3 11 4.5 8.8 6.7M11.5 9.5H3M5.2 7.3 3 9.5l2.2 2.2" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const chevron = (dir: 'left' | 'right') => (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
    <path d={dir === 'right' ? 'M3.8 2.5 6.3 5 3.8 7.5' : 'M6.2 2.5 3.7 5l2.5 2.5'} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export function AccountMenu({ left, bottom }: { left: number; bottom: number }): ReactElement {
  const accounts = useConfig()?.accounts ?? { active: null, list: [] };
  const current = accounts.list.find((a) => a.id === accounts.active);
  const [view, setView] = useState<'menu' | 'accounts'>('menu');
  const [at, setAt] = useState(-1);
  const t = useT();
  const menu: Item[] = [
    { key: 'settings', sec: 0, label: t('settings.title'), icon: I.gear, keys: ['⌘', ','], run: () => openSettings() },
    { key: 'keys', sec: 0, label: t('settings.keys'), icon: I.keyb, keys: ['?'], run: showKeys },
    ...(accounts.list.length ? [{ key: 'switch', sec: 1, label: t('shell.account.switch'), icon: switchIcon, opens: true, run: () => undefined }] : []),
  ];
  const items: Item[] =
    view === 'menu'
      ? menu
      : [
          ...accounts.list.map((a, i): Item => ({
            key: a.id,
            sec: 0,
            cls: 'acct-row',
            label: (
              <>
                <b>{accountLabel(a)}</b>
                <AccountLine account={a} list={accounts.list} />
              </>
            ),
            icon: <AccountFace account={a} className="acct-face-m" />,
            keys: i < 9 && accounts.list.length > 1 ? [accountChord(i + 1)] : [],
            on: a.id === accounts.active,
            run: () => void switchTo(a.id),
          })),
          ...(inElectron ? [{ key: 'add', sec: 0, label: t('settings.profile.addAccount'), icon: I.plus, run: askAddAccount }] : []),
          ...(current ? [{ key: 'signout', sec: 1, label: t('shell.account.signOutOf', { name: accountLabel(current) }), icon: signOutIcon, run: () => askSignOut(current.id) }] : []),
        ];
  const show = (next: 'menu' | 'accounts', byKey: boolean) => {
    setView(next);
    const mark = next === 'accounts' ? accounts.list.findIndex((a) => a.id === accounts.active) : menu.findIndex((it) => it.opens);
    setAt(byKey ? Math.max(0, mark) : -1);
  };
  const choose = (i: number, byKey = false) => {
    const it = items[i];
    if (!it) return;
    if (it.opens) return show('accounts', byKey);
    closeTop();
    it.run();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key;
      if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Enter'].includes(k)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (k === 'Enter') return choose(at, true);
      if (k === 'ArrowRight') return void (items[at]?.opens && show('accounts', true));
      if (k === 'ArrowLeft') return void (view === 'accounts' && show('menu', true));
      const step = k === 'ArrowDown' ? 1 : -1;
      setAt((a) => (a < 0 ? (step > 0 ? 0 : items.length - 1) : (a + step + items.length) % items.length));
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  });

  return (
    <div className={`pop ctxm acct ${view === 'accounts' ? 'acct-sw' : ''}`} role="menu" aria-label={view === 'menu' ? t('settings.nav.profile') : t('shell.account.switch')} style={{ left, bottom }} onContextMenu={(e) => e.preventDefault()}>
      {view === 'accounts' ? (
        <button type="button" className="acct-back" tabIndex={-1} aria-label={t('shell.back')} onClick={() => show('menu', false)}>
          <span className="ci">{chevron('left')}</span>
          <span>{t('shell.account.switch')}</span>
        </button>
      ) : null}
      {[0, 1].map((sec) =>
        items.some((it) => it.sec === sec) ? (
          <div className="ctx-sec" key={`${view}-${sec}`}>
            {items.map((it, i) =>
              it.sec !== sec ? null : (
                <button
                  key={it.key}
                  type="button"
                  role={it.on === undefined ? 'menuitem' : 'menuitemradio'}
                  aria-checked={it.on}
                  aria-haspopup={it.opens ? 'menu' : undefined}
                  className={`opt ${it.cls ?? ''} ${i === at ? 'on' : ''}`}
                  onMouseMove={() => i !== at && setAt(i)}
                  onClick={() => choose(i)}
                >
                  <span className={it.cls ? 'acct-av' : 'ci'}>{it.icon}</span>
                  <span className={it.cls ? 'acct-t' : 'lab'}>{it.label}</span>
                  <RowEnd check={!!it.on} slot={it.cls ? 'ctx-check' : undefined} keys={(it.keys ?? []).map((k, j) => <kbd key={j}>{keyCap(k)}</kbd>)} more={!!it.opens} moreRoom={items.some((x) => x.opens)} />
                </button>
              ),
            )}
          </div>
        ) : null,
      )}
    </div>
  );
}
