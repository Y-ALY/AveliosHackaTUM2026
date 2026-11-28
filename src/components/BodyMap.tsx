import type { ReactNode } from 'react'
import type { BodyRegionId } from '../cases/types'

interface Props {
  selected: BodyRegionId | null
  examined: Set<BodyRegionId>
  onSelect: (id: BodyRegionId) => void
}

// Simple front-view outline. Each region is one or more shapes sharing an id,
// so it is easy to swap in a nicer illustration later: keep the data-region
// attributes and the click handler.
const SHAPES: { region: BodyRegionId; el: ReactNode }[] = [
  { region: 'head', el: <><circle cx="100" cy="42" r="28" /><rect x="89" y="68" width="22" height="16" rx="4" /></> },
  { region: 'chest', el: <rect x="62" y="84" width="76" height="82" rx="18" /> },
  { region: 'abdomen', el: <rect x="66" y="168" width="68" height="62" rx="12" /> },
  { region: 'arms', el: <><rect x="34" y="90" width="24" height="150" rx="12" /><rect x="142" y="90" width="24" height="150" rx="12" /></> },
  { region: 'legs', el: <><rect x="67" y="232" width="31" height="190" rx="14" /><rect x="102" y="232" width="31" height="190" rx="14" /></> },
]

const LABEL_POS: Record<BodyRegionId, [number, number]> = {
  head: [100, 46],
  chest: [100, 130],
  abdomen: [100, 203],
  arms: [46, 250],
  legs: [100, 330],
}

const LABELS: Record<BodyRegionId, string> = {
  head: 'Head',
  chest: 'Chest',
  abdomen: 'Abdomen',
  arms: 'Arms',
  legs: 'Legs',
}

export function BodyMap({ selected, examined, onSelect }: Props) {
  return (
    <svg className="body-map" viewBox="0 0 200 440" role="group" aria-label="Body regions to examine">
      {SHAPES.map(({ region, el }) => {
        const cls = ['region', selected === region && 'selected', examined.has(region) && 'examined']
          .filter(Boolean)
          .join(' ')
        return (
          <g
            key={region}
            className={cls}
            data-region={region}
            role="button"
            tabIndex={0}
            aria-label={`Examine ${LABELS[region]}`}
            aria-pressed={selected === region}
            onClick={() => onSelect(region)}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onSelect(region)}
          >
            {el}
            <text x={LABEL_POS[region][0]} y={LABEL_POS[region][1]} textAnchor="middle">
              {LABELS[region]}
              {examined.has(region) ? ' ✓' : ''}
            </text>
          </g>
        )
      })}
    </svg>
  )
}
