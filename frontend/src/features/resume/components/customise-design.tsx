import { factStyles } from '@/components/ui/band-styles'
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
    <div className="flex flex-wrap items-end gap-x-6 gap-y-3 rounded-card bg-canvas p-4 shadow-edge">
      <div role="radiogroup" aria-label="Colour" className={factStyles}>
        Colour
        <span className="flex min-h-8 items-center gap-2">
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
              className="size-5 cursor-pointer appearance-none rounded-full ring-offset-2 ring-offset-canvas checked:ring-2 checked:ring-sky"
            />
          ))}
        </span>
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
