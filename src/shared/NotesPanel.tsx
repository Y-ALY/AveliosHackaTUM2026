interface Props {
  notes: string
  onChange: (notes: string) => void
}

/** Left-hand notes panel, shared by the interview, exam and plan screens. */
export function NotesPanel({ notes, onChange }: Props) {
  return (
    <aside className="panel notes">
      <h2>Your notes</h2>
      <textarea
        value={notes}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Write down what you find. Your notes are compared with the case in the debrief."
        spellCheck={false}
      />
    </aside>
  )
}
