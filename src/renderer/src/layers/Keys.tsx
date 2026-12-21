// The `?` sheet, exactly as in the mockup.
import { Fragment, type ReactElement, type ReactNode } from 'react';
import { useShortcut } from '../config';
import { keyCap, shortcutKeys } from '../platform';
import { CANVAS_NAME } from '../../../shared/canvasAgent';
import { useT } from '../../../shared/i18n/react';

const K = (...ks: string[]) => (
  <>
    {ks.map((k, i) => (
      <kbd key={i}>{keyCap(k)}</kbd>
    ))}
  </>
);
const note = (s: string) => <span style={{ fontSize: 12, color: 'var(--text-3)' }}>{s}</span>;

function Col({ title, rows }: { title: string; rows: [string, ReactNode][] }) {
  return (
    <div className="ks">
      <h4>{title}</h4>
      {rows.map(([l, k]) => (
        <div key={l}>
          <span>{l}</span>
          <span>{k}</span>
        </div>
      ))}
    </div>
  );
}

export function Keys(): ReactElement {
  const quick = shortcutKeys(useShortcut());
  const t = useT();
  return (
    <div className="pop modal keys-sheet">
      <div className="ksh">
        <b>{t('settings.keys')}</b>
        <kbd>esc</kbd>
      </div>
      <div className="ks-grid">
        <Col
          title={t('shell.keys.everywhere')}
          rows={[
            [t('shell.search'), K('⌘', 'K')],
            [t('shell.newTask'), K('N')],
            [t('shell.keys.quickAdd'), K(...quick)],
            [t('shell.keys.goTasks'), K('T')],
            [t('shell.keys.goCalendar'), K('C')],
            [t('shell.keys.goInbox'), K('I')],
            [t('shell.keys.goAgents'), K('A')],
            [t('shell.keys.goDocs'), K('D')],
            [t('shell.keys.listBoard'), K('⌘', 'B')],
            [t('shell.keys.sidebar'), K('⌘', '\\')],
            [t('shell.keys.exitSplit'), K('⌥', '⌘', '\\')],
            [t('shell.keys.flight'), K('F')],
            [t('shell.keys.filter'), K('⇧', 'F')],
            [t('shell.undo'), K('⌘', 'Z')],
            [t('shell.keys.close'), K('esc')],
            [t('shell.keys.sheet'), K('?')],
          ]}
        />
        <Col
          title={t('shell.keys.task')}
          rows={[
            [
              t('shell.keys.moveSelection'),
              <Fragment key="jk">
                {K('J')}
                {K('K')}
              </Fragment>,
            ],
            [t('shell.keys.hoverRow'), note(t('shell.keys.hoverRowNote'))],
            [t('shell.keys.status'), K('S')],
            [t('shell.keys.priority'), K('P')],
            [t('shell.keys.tags'), K('L')],
            [t('shell.keys.schedule'), K('⇧', 'D')],
            [t('shell.keys.markDone'), K('S', 'D')],
            [t('settings.rename'), K('R')],
            [t('shell.keys.open'), K('↵')],
            [t('shell.keys.select'), K('X')],
            [t('shell.keys.selectMore'), K('⇧', '↑↓')],
            [t('shell.keys.selectAll'), K('⌘', 'A')],
            [t('settings.delete'), K('⌘', '⌫')],
          ]}
        />
        <Col
          title={t('shell.nav.inbox')}
          rows={[
            [
              t('shell.keys.move'),
              <Fragment key="ijk">
                {K('J')}
                {K('K')}
              </Fragment>,
            ],
            [t('shell.keys.readUnread'), K('U')],
            [t('shell.keys.allRead'), K('⇧', 'U')],
            [t('shell.keys.later'), K('Z')],
            [t('shell.keys.archive'), K('E')],
            [t('shell.keys.archiveAll'), K('⇧', 'E')],
            [t('shell.keys.makeTask'), K('N')],
            [t('shell.keys.openSource'), K('O')],
          ]}
        />
        <Col
          title={t('shell.nav.agents')}
          rows={[
            [
              t('shell.keys.move'),
              <Fragment key="ajk">
                {K('J')}
                {K('K')}
              </Fragment>,
            ],
            [t('shell.keys.reply'), K('↵')],
            [t('shell.keys.pin'), K('P')],
            [t('shell.keys.archiveChat'), K('E')],
            [t('shell.keys.archiveFinished'), K('⇧', 'E')],
            [t('shell.keys.unread'), K('U')],
            [t('shell.keys.allRead'), K('⇧', 'U')],
            [t('shell.keys.makeTask'), K('N')],
            [t('shell.keys.openIn', { name: CANVAS_NAME }), K('O')],
          ]}
        />
        <Col
          title={t('shell.nav.calendar')}
          rows={[
            [t('time.today'), K('T')],
            [
              t('shell.keys.prevNext'),
              <Fragment key="lr">
                {K('←')}
                {K('→')}
              </Fragment>,
            ],
            [t('shell.keys.weekDay'), K('W')],
            [t('shell.keys.addToSession'), K('A')],
            [t('shell.keys.removeCal'), K('⌫')],
            [t('shell.keys.newSession'), note(t('shell.keys.dragGrid'))],
            [t('shell.keys.tagIn'), note(t('shell.keys.dragOnto'))],
            [t('shell.keys.resize'), note(t('shell.keys.dragEdge'))],
          ]}
        />
      </div>
    </div>
  );
}
