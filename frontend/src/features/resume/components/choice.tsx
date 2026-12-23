interface ChoiceProps {
  label: string
  value: string
  /** What is saved, and its name. */
  options: [value: string, name: string][]
  canEdit: boolean
  onChange: (value: string) => void
}

/** A small menu with its name in front; only the chosen name for those who cannot edit. */
export function Choice({ label, value, options, canEdit, onChange }: ChoiceProps) {
  return (
    <label className="flex items-center gap-2 text-small text-ink-muted">
      {label}
      {canEdit ? (
        <select
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="h-8 rounded-field bg-canvas pr-8 pl-2.5 text-small text-ink-strong ring-1 ring-line ring-inset hover:ring-line-strong focus-visible:ring-sky"
        >
          {options.map(([option, name]) => (
            <option key={option} value={option}>
              {name}
            </option>
          ))}
        </select>
      ) : (
        <span className="font-medium text-ink-strong">
          {options.find(([option]) => option === value)?.[1]}
        </span>
      )}
    </label>
  )
}
