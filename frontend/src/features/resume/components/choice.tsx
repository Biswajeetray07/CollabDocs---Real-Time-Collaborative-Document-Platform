import { factControl, factStyles, factValue } from '@/components/ui/band-styles'
import { cn } from '@/lib/cn'

interface ChoiceProps {
  label: string
  value: string
  /** What is saved, and its name. */
  options: [value: string, name: string][]
  canEdit: boolean
  onChange: (value: string) => void
}

/** A small menu with its name above it; only the chosen name for those who cannot edit. */
export function Choice({ label, value, options, canEdit, onChange }: ChoiceProps) {
  return (
    <label className={factStyles}>
      {label}
      {canEdit ? (
        <select
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className={cn(factControl, 'pr-8 pl-2.5')}
        >
          {options.map(([option, name]) => (
            <option key={option} value={option}>
              {name}
            </option>
          ))}
        </select>
      ) : (
        <span className={factValue}>{options.find(([option]) => option === value)?.[1]}</span>
      )}
    </label>
  )
}
