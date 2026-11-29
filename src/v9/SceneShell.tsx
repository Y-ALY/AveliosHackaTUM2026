import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import type { Phase } from '../voice/types';
import CueHomeLink from '../components/CueHomeLink';
import './shell.css';

export type ActivePhase = Exclude<Phase, 'debrief'>;

type SceneShellProps = {
  phase: Phase | 'stats';
  tools: ReactNode;
  timer?: ReactNode;
  backdrop?: 'clear' | 'blurred';
  drawer?: ReactNode;
  onHome?(): void;
  children: ReactNode;
} & ({ showPhases?: true; onPhase(phase: ActivePhase): void } | { showPhases: false; onPhase?: never });

export function SceneShell({ phase, onPhase, showPhases, tools, timer, backdrop = 'clear', drawer, children, onHome }: SceneShellProps) {
  const toolbar = showPhases === false ? 'entry-bar' : 'consultation-bar';
  const inDebrief = phase === 'debrief';
  return <main className="scene-shell" data-phase={phase} data-backdrop={backdrop}>
    <SceneHeader toolbar={toolbar} tools={tools} timer={timer} onHome={onHome} split={inDebrief}>
      {showPhases !== false &&
        <nav aria-label="Consultation phases">
          {([['interview', 'Talk'], ['exam', 'Examine'], ['plan', 'Prescribe']] as const).map(([id, label]) =>
            <button type="button" key={id} disabled={inDebrief} aria-current={id === phase ? 'step' : undefined} onClick={() => onPhase(id)}>{label}</button>)}
          <button type="button" className="debrief-phase" disabled aria-label="Debrief" aria-current={inDebrief ? 'step' : undefined}
            title={inDebrief ? 'Debrief' : 'Finish the check-up to unlock Debrief'}>
            <svg className="scene-tool-icon" viewBox="0 0 24 24" aria-hidden="true">{inDebrief
              ? <path d="M5 3h14v18H5zM8 9l2 2 5-5m-7 9h8m-8 3h8" />
              : <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>}</svg>
            <span>Debrief</span>
          </button>
        </nav>}
    </SceneHeader>
    <div className="scene-content">{children}</div>
    {drawer}
  </main>;
}

export function SceneHeader({ toolbar, tools, timer, onHome, children, split = false }: {
  toolbar: 'consultation-bar' | 'entry-bar' | 'entry-bar teacher-bar';
  tools: ReactNode;
  timer?: ReactNode;
  split?: boolean;
  onHome?(): void;
  children?: ReactNode;
}) {
  const [hintDismissed, setHintDismissed] = useState(false);
  return <header className={`scene-bar scene-toolbar ${toolbar}${split ? ' split-toolbar' : ''}`}>
    <div className="cue-header-start">
      <CueHomeLink />
      {children || <a className="entry-brand" href="/" onClick={onHome ? event => { event.preventDefault(); onHome(); } : undefined}>Virtual Interview Patient</a>}
      {split && timer}
    </div>
    {!split && timer}
    <div className="scene-tools" data-hint-dismissed={hintDismissed || undefined}
      onFocus={() => setHintDismissed(false)}
      onKeyDown={event => { if (event.key === 'Escape') setHintDismissed(true); }}>{tools}</div>
  </header>;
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
  useLayoutEffect(() => {
    // An action can replace the focused control by switching drawer views.
    if (open && dialog.current?.open && document.activeElement === document.body) {
      document.getElementById(`${prefix}-tab-${active}`)?.focus();
    }
  }, [active, open, prefix]);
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
