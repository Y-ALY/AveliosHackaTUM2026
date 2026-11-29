import { useEffect, useId, useRef, type ReactNode } from 'react';
import type { Phase } from '../voice/types';
import CueHomeLink from '../components/CueHomeLink';
import './shell.css';

export type ActivePhase = Exclude<Phase, 'debrief'>;

type SceneShellProps = {
  phase: Phase | 'stats';
  tools: ReactNode;
  backdrop?: 'clear' | 'blurred';
  drawer?: ReactNode;
  onHome?(): void;
  children: ReactNode;
} & ({ showPhases?: true; onPhase(phase: ActivePhase): void } | { showPhases: false; onPhase?: never });

export function SceneShell({ phase, onPhase, showPhases, tools, backdrop = 'clear', drawer, children, onHome }: SceneShellProps) {
  return <main className="scene-shell" data-phase={phase} data-backdrop={backdrop}>
    <header className="scene-bar">
      <div className="cue-header-start">
        <CueHomeLink />
        {showPhases === false ? <a className="entry-brand" href="/" onClick={onHome ? event => { event.preventDefault(); onHome(); } : undefined}><span aria-hidden="true">V</span>Virtual Interview Patient</a> :
        <nav aria-label="Consultation phases">
          {([['interview', 'Talk'], ['exam', 'Examine'], ['plan', 'Prescribe']] as const).map(([id, label]) =>
            <button type="button" key={id} aria-current={id === phase ? 'step' : undefined} onClick={() => onPhase(id)}>{label}</button>)}
          <button type="button" disabled title="Finish the check-up to unlock Debrief">Debrief</button>
        </nav>}
      </div>
      <div className="scene-tools">{tools}</div>
    </header>
    <div className="scene-content">{children}</div>
    {drawer}
  </main>;
}

interface SceneDrawerProps {
  open: boolean;
  title: string;
  tabs: { id: string; label: string; panel: ReactNode }[];
  active: string;
  onActive(id: string): void;
  onClose(): void;
}

export function SceneDrawer({ open, title, tabs, active, onActive, onClose }: SceneDrawerProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const prefix = useId();
  const label = tabs.find(tab => tab.id === active)?.label ?? title;
  useEffect(() => {
    if (open) dialog.current?.show();
    else dialog.current?.close();
  }, [open]);

  return <dialog ref={dialog} className="scene-drawer" closedby={active === 'Settings' ? 'any' : 'closerequest'}
    aria-label={label} onClose={onClose}>
    <div className="drawer-head">
      <div className="drawer-tabs" role="tablist" aria-label={title}>
        {tabs.map((tab, i) => <button type="button" role="tab" key={tab.id} id={`${prefix}-tab-${tab.id}`}
          aria-controls={`${prefix}-panel-${tab.id}`} aria-selected={active === tab.id} tabIndex={active === tab.id ? 0 : -1}
          onClick={() => onActive(tab.id)} onKeyDown={event => {
            let index: number;
            switch (event.key) {
              case 'Home': index = 0; break;
              case 'End': index = tabs.length - 1; break;
              case 'ArrowLeft': index = (i - 1 + tabs.length) % tabs.length; break;
              case 'ArrowRight': index = (i + 1) % tabs.length; break;
              default: return;
            }
            event.preventDefault();
            onActive(tabs[index].id);
            document.getElementById(`${prefix}-tab-${tabs[index].id}`)?.focus();
          }}>{tab.label}</button>)}
      </div>
      <button type="button" className="secondary" onClick={() => dialog.current?.close()}>Close {label.toLowerCase()}</button>
    </div>
    {tabs.map(tab => <div role="tabpanel" key={tab.id} id={`${prefix}-panel-${tab.id}`}
      aria-labelledby={`${prefix}-tab-${tab.id}`} hidden={active !== tab.id}>
      {active === tab.id && tab.panel}
    </div>)}
  </dialog>;
}
