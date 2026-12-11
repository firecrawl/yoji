// The overlay stack (the mockup's #layer): modals get a scrim that closes them. The New task modal draws its own scrim
// and plays out after it closes: its layer is gone at once (focus, keys and the next layer act as if it were), while
// its box stays on screen, inert, until it has faded. A New task opened meanwhile takes that box over and turns it around.
import { Fragment, useEffect, useReducer, useRef, type ReactElement } from 'react';
import { closeTop, removeLayer, useUI, type Layer } from '../store';
import { AccountMenu } from './AccountMenu';
import { BlockPop } from './BlockPop';
import { ContextMenu } from './ContextMenu';
import { DisplayPop } from './Display';
import { Keys } from './Keys';
import { Menu } from './Menu';
import { QuickAdd } from './QuickAdd';
import { PropCard } from './Submenu';
import { TaskPanel } from './TaskPanel';

type QuickLayer = Extract<Layer, { type: 'quick' }>;

export function Layers(): ReactElement {
  const { layers } = useUI();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  /** Each open New task layer's box (a React key), and the closed one still playing out, if any. */
  const boxes = useRef(new Map<number, number>());
  const leaving = useRef<{ layer: QuickLayer; box: number } | null>(null);
  const seen = useRef<Layer[]>([]);
  for (const l of seen.current) {
    if (l.type !== 'quick' || layers.some((x) => x.key === l.key)) continue;
    leaving.current = { layer: l, box: boxes.current.get(l.key) ?? l.key };
    boxes.current.delete(l.key);
  }
  for (const l of layers) {
    if (l.type !== 'quick' || boxes.current.has(l.key)) continue;
    boxes.current.set(l.key, leaving.current?.box ?? l.key);
    leaving.current = null;
  }
  seen.current = layers;
  useEffect(() => {
    document.documentElement.classList.toggle('layer-open', layers.length > 0);
  }, [layers.length]);
  const out = leaving.current;
  const quick = (l: QuickLayer, gone: boolean) => (
    <QuickAdd
      key={`q${gone ? out!.box : boxes.current.get(l.key)}`}
      form={l.key}
      status={l.status}
      draft={l.draft}
      project={l.project}
      onClose={closeTop}
      leaving={gone}
      onGone={gone ? () => { if (leaving.current === out) { leaving.current = null; redraw(); } } : undefined}
    />
  );
  return (
    <div id="layer">
      {[
        ...(out ? [quick(out.layer, true)] : []),
        ...layers.map((l) =>
        l.type === 'quick' ? (
          quick(l, false)
        ) : (
          <Fragment key={l.key}>
            {l.kind === 'modal' ? (
              <div
                className={`scrim ${l.type === 'menu' && l.spec.anchor ? 'clear' : ''}`}
                onPointerDown={(e) => {
                  e.preventDefault();
                  closeTop();
                }}
              />
            ) : null}
            {l.type === 'menu' ? <Menu spec={l.spec} /> : null}
            {l.type === 'keys' ? <Keys /> : null}
            {l.type === 'task' ? <TaskPanel id={l.id} /> : null}
            {l.type === 'ctx' ? <ContextMenu x={l.x} y={l.y} sub={l.sub} bulk={l.bulk} /> : null}
            {l.type === 'account' ? <AccountMenu left={l.left} bottom={l.bottom} /> : null}
            {l.type === 'display' ? <DisplayPop right={l.right} top={l.top} /> : null}
            {l.type === 'bpop' ? <BlockPop id={l.id} focus={l.focus} layerKey={l.key} /> : null}
            {l.type === 'prop' ? <PropCard el={l.el} picker={l.picker} keys={l.keys} onClose={() => removeLayer(l.key)} /> : null}
          </Fragment>
        ),
        ),
      ]}
    </div>
  );
}
