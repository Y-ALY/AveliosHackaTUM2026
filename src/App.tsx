import { useCallback, useState } from 'react'
import { stableAngina } from './cases/stableAngina'
import { ExamScreen } from './exam/ExamScreen'
import { PlanScreen } from './plan/PlanScreen'
import type { NewLogEvent } from './shared/integration'
import type { LogEvent, Phase } from './shared/types'
import './App.css'

const PHASES: { id: Phase; label: string; owner: string }[] = [
  { id: 'walkin', label: 'Walk-in', owner: 'Antonio' },
  { id: 'interview', label: 'Interview', owner: 'Antonio' },
  { id: 'exam', label: 'Exam', owner: 'Ou' },
  { id: 'plan', label: 'Plan', owner: 'Ou' },
  { id: 'debrief', label: 'Debrief', owner: 'Jason' },
]

export default function App() {
  const caseFile = stableAngina
  const [phase, setPhase] = useState<Phase>('exam')
  const [notes, setNotes] = useState('')
  const [events, setEvents] = useState<LogEvent[]>([])
  const [showLog, setShowLog] = useState(false)

  const log = useCallback((e: NewLogEvent) => {
    setEvents((prev) => [...prev, { ...e, t: Date.now() } as LogEvent])
  }, [])

  // Placeholder until the Realtime voice session exists: browser speech.
  const speak = useCallback((line: string) => {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel()
      window.speechSynthesis.speak(new SpeechSynthesisUtterance(line))
    }
  }, [])

  return (
    <div className="app">
      <header className="topbar">
        <strong>VIP · {caseFile.patient.name}, {caseFile.patient.age}</strong>
        <nav>
          {PHASES.map((p) => (
            <button key={p.id} className={phase === p.id ? 'tab active' : 'tab'} onClick={() => setPhase(p.id)}>
              {p.label}
            </button>
          ))}
        </nav>
        <button className="tab" onClick={() => setShowLog((s) => !s)}>
          Log ({events.length})
        </button>
      </header>

      <main>
        {phase === 'exam' && (
          <ExamScreen
            caseFile={caseFile}
            notes={notes}
            onNotesChange={setNotes}
            onDone={() => setPhase('plan')}
            speak={speak}
            log={log}
          />
        )}
        {phase === 'plan' && (
          <PlanScreen
            caseFile={caseFile}
            notes={notes}
            onNotesChange={setNotes}
            onDone={() => setPhase('debrief')}
            speak={speak}
            log={log}
          />
        )}
        {(phase === 'walkin' || phase === 'interview' || phase === 'debrief') && (
          <div className="placeholder">
            <h2>{PHASES.find((p) => p.id === phase)?.label}</h2>
            <p>{PHASES.find((p) => p.id === phase)?.owner} is building this screen.</p>
          </div>
        )}
      </main>

      {showLog && <pre className="log">{JSON.stringify(events, null, 2)}</pre>}
    </div>
  )
}
