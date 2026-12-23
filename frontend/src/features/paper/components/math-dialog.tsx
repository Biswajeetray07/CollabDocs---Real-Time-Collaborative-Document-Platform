import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/input'
import { loadMath, mathProblem, MAX_LATEX_LENGTH, tidyLatex, type Formula } from '../math'
import { MathView } from './math-view'

interface MathFormProps {
  /** What to start from. */
  formula: Formula
  isNew: boolean
  onSave: (formula: Formula) => void
  onRemove: () => void
  onClose: () => void
}

/** Writes a formula in LaTeX, and shows how it will look. */
export function MathDialog({
  open,
  formula,
  ...props
}: Omit<MathFormProps, 'formula'> & { open: boolean; formula: Formula | null }) {
  return (
    <Dialog
      open={open}
      onClose={props.onClose}
      title={props.isNew ? 'Add equation' : 'Edit equation'}
      description="Write it in LaTeX, or start with the buttons."
      size="lg"
    >
      {/* Drawn only while the dialog is open, so it always starts from the formula. */}
      {formula && <MathForm formula={formula} {...props} />}
    </Dialog>
  )
}

const PARTS: [label: string, latex: string][] = [
  ['Fraction', '\\frac{a}{b}'],
  ['Power', '^{2}'],
  ['Index', '_{i}'],
  ['Root', '\\sqrt{x}'],
  ['Sum', '\\sum_{i=1}^{n} '],
  ['Integral', '\\int_{a}^{b} '],
  ['Matrix', '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}'],
  ['α', '\\alpha '],
  ['β', '\\beta '],
  ['γ', '\\gamma '],
  ['θ', '\\theta '],
  ['λ', '\\lambda '],
  ['μ', '\\mu '],
  ['π', '\\pi '],
  ['σ', '\\sigma '],
  ['Δ', '\\Delta '],
  ['Ω', '\\Omega '],
  ['≤', '\\leq '],
  ['≥', '\\geq '],
  ['≠', '\\neq '],
  ['≈', '\\approx '],
  ['±', '\\pm '],
  ['×', '\\times '],
  ['→', '\\to '],
  ['∞', '\\infty '],
]

function MathForm({ formula, isNew, onSave, onRemove, onClose }: MathFormProps) {
  const [text, setText] = useState(formula.latex)
  const [isBlock, setIsBlock] = useState(formula.isBlock)
  const field = useRef<HTMLTextAreaElement>(null)

  // Until then nothing can be said about what is written.
  const [canCheck, setCanCheck] = useState(false)
  useEffect(() => {
    loadMath().then(
      () => setCanCheck(true),
      () => undefined,
    )
  }, [])

  const latex = tidyLatex(text, isBlock)
  const problem = canCheck && latex ? mathProblem({ latex, isBlock }) : null

  /** Puts it at the cursor, and selects the first part to fill in. */
  function insert(part: string) {
    const input = field.current
    if (!input) return
    const { value, selectionStart: start, selectionEnd: end } = input
    input.value = value.slice(0, start) + part + value.slice(end)
    const gap = part.startsWith('\\begin') ? null : /\{([^{}]+)\}/.exec(part)
    const from = start + (gap ? gap.index + 1 : part.length)
    input.focus()
    input.setSelectionRange(from, from + (gap ? gap[1].length : 0))
    setText(input.value)
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (latex && !problem) onSave({ latex, isBlock })
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-1">
        {PARTS.map(([label, part]) => (
          <button
            key={label}
            type="button"
            title={part.trim()}
            onClick={() => insert(part)}
            className="h-8 min-w-8 rounded-chip px-2 text-small text-ink-muted ring-1 ring-line-soft transition-colors ring-inset hover:bg-surface-soft hover:text-ink-strong"
          >
            {label}
          </button>
        ))}
      </div>

      <Textarea
        ref={field}
        autoFocus
        rows={3}
        aria-label="Equation in LaTeX"
        aria-invalid={problem ? true : undefined}
        placeholder="E = mc^2"
        spellCheck={false}
        className="font-mono"
        maxLength={MAX_LATEX_LENGTH}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
          event.preventDefault()
          event.currentTarget.form?.requestSubmit()
        }}
      />

      <div className="flex min-h-24 flex-col justify-center rounded-card bg-surface-soft px-4 py-3 text-center text-ink-strong">
        {latex ? (
          <MathView latex={latex} isBlock={isBlock} />
        ) : (
          <span className="text-small text-ink-faint">Your equation appears here</span>
        )}
      </div>
      {problem && (
        <p role="status" className="text-small wrap-anywhere text-coral-deep">
          Not finished yet: {problem}
        </p>
      )}

      <fieldset className="flex flex-wrap gap-x-6 gap-y-2 text-ui">
        <legend className="sr-only">Where it goes</legend>
        <label className="flex cursor-pointer items-center gap-2">
          <input
            type="radio"
            name="place"
            className="size-4 accent-primary"
            checked={isBlock}
            onChange={() => setIsBlock(true)}
          />
          On its own line, with a number
        </label>
        <label className="flex cursor-pointer items-center gap-2">
          <input
            type="radio"
            name="place"
            className="size-4 accent-primary"
            checked={!isBlock}
            onChange={() => setIsBlock(false)}
          />
          In the sentence
        </label>
      </fieldset>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-small text-ink-muted">Enter saves, Shift+Enter starts a new line</span>
        <div className="flex gap-2">
          {!isNew && (
            <Button variant="ghost" size="sm" onClick={onRemove}>
              Remove
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={!latex || problem !== null}>
            {isNew ? 'Add' : 'Save'}
          </Button>
        </div>
      </div>
    </form>
  )
}
