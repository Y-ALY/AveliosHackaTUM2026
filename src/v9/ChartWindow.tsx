import type { ReactNode } from 'react';
import './chart.css';

interface ChartWindowProps {
  title: string;
  header: { label: string; value: string }[];
  badge?: string;
  children: ReactNode;
}

export function ChartWindow({ title, header: [patient, ...details], badge, children }: ChartWindowProps) {
  return <section className="chart-window" aria-label={title}>
    <div className="chart-titlebar">
      <h1>{title}</h1>
      {badge && <span className="chart-badge">{badge}</span>}
    </div>
    <header className="chart-patient">
      {patient && <strong>{patient.value}</strong>}
      <dl>{details.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </header>
    {children}
  </section>;
}
