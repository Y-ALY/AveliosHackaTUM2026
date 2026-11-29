import { useState } from 'react';
import { StreakBadge } from '../streak/StreakBadge';
import ThemeToggle from '../components/ThemeToggle';
import { SceneShell } from '../v9/SceneShell';
import './entrance.css';

export type Role = 'student' | 'teacher';
export type SignIn = { role: Role; name: string };

export default function EntranceScreen({ onSignIn, preferredRole }: { onSignIn(signIn: SignIn): void; preferredRole?: Role }) {
  const [name, setName] = useState('');

  return <SceneShell phase="interview" showPhases={false} backdrop="blurred" tools={<ThemeToggle />}>
    <div className="entrance-layout">
      <form className="entry-card entrance-card" aria-labelledby="entrance-title" method="post" onSubmit={event => {
        event.preventDefault();
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        const role = preferredRole ?? (submitter?.getAttribute('value') === 'teacher' ? 'teacher' : 'student');
        onSignIn({ role, name: name.trim() || (role === 'teacher' ? 'Teacher' : 'Student') });
      }}>
        <h1 id="entrance-title">Sign in</h1>
        <div className="entrance-field">
          <label htmlFor="entrance-name">Name</label>
          <input id="entrance-name" name="name" autoComplete="name" value={name} onChange={event => setName(event.target.value)} />
        </div>
        <div className="entrance-field">
          <label htmlFor="entrance-password">Password</label>
          <input id="entrance-password" type="password" autoComplete="off" />
        </div>
        <div className="entrance-actions">
          {preferredRole !== 'teacher' && <button type="submit" value="student" className="primary">Sign in as student</button>}
          {preferredRole !== 'student' && <button type="submit" value="teacher" className="secondary">Sign in as teacher</button>}
        </div>
        {preferredRole !== 'teacher' && <section className="entrance-practice" data-slot="streak" aria-labelledby="practice-title">
          <h2 id="practice-title">Student practice streak</h2>
          <StreakBadge />
        </section>}
      </form>
    </div>
  </SceneShell>;
}
