import { useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import type { Phase } from '../voice/types';
import './shell.css';

type SceneShellProps = {
  phase: Phase | 'stats';
  tools: ReactNode;
  timer?: ReactNode;
  entryHeader?: boolean;
  backdrop?: 'clear' | 'blurred';
  drawer?: ReactNode;
  onHome?(): void;
  children: ReactNode;
} & ({ showPhases?: true; onPhase(phase: Phase): void } | { showPhases: false; onPhase?: never });

export function SceneShell({ phase, onPhase, showPhases, entryHeader, tools, timer, backdrop = 'clear', drawer, children, onHome }: SceneShellProps) {
  const [hintDismissed, setHintDismissed] = useState(false);
  const toolbar = showPhases !== false ? 'consultation-bar' : entryHeader ? 'entry-bar' : '';
  return <main className="scene-shell" data-phase={phase} data-backdrop={backdrop}>
    <header className={toolbar ? `scene-bar scene-toolbar ${toolbar}` : 'scene-bar'}>
      {showPhases === false ? <a className="entry-brand" href="/" onClick={onHome ? event => { event.preventDefault(); onHome(); } : undefined}><span aria-hidden="true">V</span>Virtual Interview Patient</a> :
      <nav aria-label="Consultation phases">
        {([['interview', 'Talk'], ['exam', 'Examine'], ['plan', 'Prescribe']] as const).map(([id, label]) =>
          <button type="button" key={id} aria-current={id === phase ? 'step' : undefined} onClick={() => onPhase(id)}>{label}</button>)}
      </nav>}
      {timer}
      <div className="scene-tools" {...(toolbar && {
        'data-hint-dismissed': hintDismissed || undefined,
        onFocus: () => setHintDismissed(false),
        onKeyDown: event => { if (event.key === 'Escape') setHintDismissed(true); },
      })}>{tools}</div>
    </header>
    <div className="scene-content">{children}</div>
    {drawer}
  </main>;
}

export function SceneTool({ label, icon, children, ...props }: ComponentProps<'button'> & { label: string; icon: string }) {
  return <button type="button" aria-label={label} title={label} {...props}>
    <svg className="scene-tool-icon" viewBox="0 0 24 24" aria-hidden="true"><path d={icon} /></svg>
    <span className="scene-tool-label">{children ?? label}</span>
  </button>;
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
  // The native close event can arrive after the next drawer has opened.
  const closeDrawer = () => {
    dialog.current?.close();
    onClose();
  };

  return <dialog ref={dialog} className="scene-drawer" closedby={active === 'Settings' ? 'any' : 'closerequest'}
    aria-label={label} onCancel={event => { event.preventDefault(); closeDrawer(); }}>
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
      <button type="button" className="secondary" onClick={closeDrawer}>Close {label.toLowerCase()}</button>
    </div>
    {tabs.map(tab => <div role="tabpanel" key={tab.id} id={`${prefix}-panel-${tab.id}`}
      aria-labelledby={`${prefix}-tab-${tab.id}`} hidden={active !== tab.id}>
      {active === tab.id && tab.panel}
    </div>)}
  </dialog>;
}
