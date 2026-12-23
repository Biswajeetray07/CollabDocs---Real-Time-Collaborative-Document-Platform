import { Button } from '@/components/ui/button'
import { ACCENTS, DESIGNS, FONTS, lookOf, MARGINS, SPACINGS, TEXT_SIZES } from '../designs'
import type { ResumeDetails, ResumeStyle } from '../types'
import { Choice } from './choice'

interface CustomiseDesignProps {
  details: ResumeDetails
  onChange: (style: ResumeStyle) => void
}

/** Colour, font, text size, spacing and margins, on top of the design. */
export function CustomiseDesign({ details, onChange }: CustomiseDesignProps) {
  const { style } = details
  const own = DESIGNS[details.design]
  const { accent } = lookOf(details)
  const isChanged = Object.values(style).some((value) => value !== undefined)

  const change = (changes: ResumeStyle) => onChange({ ...style, ...changes })
  /** With what the design has first: choosing it takes the change back. */
  const withOwn = (options: [string, string][], ownName?: string): [string, string][] => [
    ['', ownName ? `As in the design (${ownName})` : 'As in the design'],
    ...options,
  ]

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-field bg-surface-soft px-3 py-3">
      <div
        role="radiogroup"
        aria-label="Colour"
        className="flex items-center gap-2 text-small text-ink-muted"
      >
        Colour
        {ACCENTS.map(([color, name]) => (
          <input
            key={color}
            type="radio"
            name="resume-accent"
            aria-label={name}
            title={color === own.accent ? `${name} (as in the design)` : name}
            checked={color === accent}
            onChange={() => change({ accent: color === own.accent ? undefined : color })}
            style={{ backgroundColor: color }}
            className="size-5 cursor-pointer appearance-none rounded-full ring-offset-2 ring-offset-surface-soft checked:ring-2 checked:ring-sky"
          />
        ))}
      </div>
      <Choice
        label="Font"
        value={style.font ?? ''}
        options={withOwn(
          Object.entries(FONTS).map(([font, { label }]) => [font, label]),
          FONTS[own.font].label,
        )}
        canEdit
        onChange={(font) => change({ font: (font as ResumeStyle['font'] | '') || undefined })}
      />
      <Choice
        label="Text size"
        value={String(style.size ?? '')}
        options={withOwn(
          TEXT_SIZES.map((size) => [String(size), `${size} pt`]),
          `${own.size} pt`,
        )}
        canEdit
        onChange={(size) => change({ size: Number(size) || undefined })}
      />
      <Choice
        label="Spacing"
        value={style.spacing ?? ''}
        options={withOwn(Object.entries(SPACINGS))}
        canEdit
        onChange={(spacing) =>
          change({ spacing: (spacing as ResumeStyle['spacing'] | '') || undefined })
        }
      />
      <Choice
        label="Margins"
        value={style.margins ?? ''}
        options={withOwn(Object.entries(MARGINS))}
        canEdit
        onChange={(margins) =>
          change({ margins: (margins as ResumeStyle['margins'] | '') || undefined })
        }
      />
      {isChanged && (
        <Button variant="secondary" size="sm" onClick={() => onChange({})}>
          Back to the design
        </Button>
      )}
    </div>
  )
}
