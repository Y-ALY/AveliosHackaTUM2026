import ThemeToggle from '../components/ThemeToggle';
import { StreakBadge } from '../streak/StreakBadge';
import { loadStats, recordTeacherActivity } from '../stats/store';
import { SceneShell } from '../v9/SceneShell';
import './teacher.css';

export default function TeacherScreen({ onOpenSample, onSignOut }: {
  onOpenSample(): void;
  onSignOut(): void;
}) {
  const { consultations } = loadStats();

  return <SceneShell phase="interview" showPhases={false} backdrop="blurred" tools={<>
    <ThemeToggle />
    <button type="button" className="sign-out" onClick={onSignOut}>Sign out</button>
  </>}>
    <div className="entrance-layout">
      <section className="entry-card teacher-card" aria-labelledby="teacher-title">
        <h1 id="teacher-title">Teacher view</h1>
        <p>The teacher view is coming soon.</p>
        <div data-slot="streak"><StreakBadge role="teacher" /></div>
        <h2>Consultations finished on this device</h2>
        {consultations.length ? <ul className="teacher-consultations">
          {consultations.map(({ patientName, caseTitle, finishedAt }, index) => <li key={index}>
            <strong>{patientName}</strong>
            <time dateTime={finishedAt}>{new Date(finishedAt).toLocaleDateString()}</time>
            <p>{caseTitle}</p>
          </li>)}
        </ul> : <p>No consultations finished yet.</p>}
        <button type="button" className="primary" onClick={() => {
          recordTeacherActivity();
          onOpenSample();
        }}>Open sample debrief</button>
      </section>
    </div>
  </SceneShell>;
}
