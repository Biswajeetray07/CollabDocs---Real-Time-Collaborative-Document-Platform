import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import type { AssistantQuestion } from '../types'

interface QuestionFormProps {
  questions: AssistantQuestion[]
  /** Sends your answer as your next message. */
  onAnswer: (text: string) => void
}

/** What the assistant needs to know before it goes on: click an answer or type your own. */
export function QuestionForm({ questions, onAnswer }: QuestionFormProps) {
  const [answers, setAnswers] = useState<string[]>(() => questions.map(() => ''))
  const complete = answers.every((answer) => answer.trim())

  function answer(index: number, text: string) {
    setAnswers((current) => current.map((value, at) => (at === index ? text : value)))
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!complete) return
    onAnswer(
      questions.length === 1
        ? answers[0].trim()
        : questions.map(({ question }, index) => `${question} ${answers[index].trim()}`).join('\n'),
    )
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 rounded-card p-3 ring-1 ring-line ring-inset">
      {questions.map(({ question, options }, index) => (
        <fieldset key={index} className="flex min-w-0 flex-col gap-2">
          <legend className="mb-2 text-small font-medium text-ink-strong">{question}</legend>
          {options.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {options.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={answers[index] === option}
                  // A single question needs no more than the click.
                  onClick={() => (questions.length === 1 ? onAnswer(option) : answer(index, option))}
                  className={cn(
                    'rounded-field px-2.5 py-1.5 text-left text-small ring-1 ring-inset transition-colors',
                    answers[index] === option
                      ? 'bg-sky-wash font-medium text-sky-deep ring-sky-line'
                      : 'text-ink ring-line hover:bg-surface-soft',
                  )}
                >
                  {option}
                </button>
              ))}
            </div>
          )}
          <input
            value={options.includes(answers[index]) ? '' : answers[index]}
            onChange={(event) => answer(index, event.target.value)}
            maxLength={500}
            aria-label={`Your own answer: ${question}`}
            placeholder={options.length ? 'Or type your own…' : 'Your answer…'}
            className="h-9 rounded-field bg-canvas px-3 text-small text-ink ring-1 ring-line ring-inset placeholder:text-ink-faint focus:ring-2 focus:ring-sky focus:outline-none"
          />
        </fieldset>
      ))}
      <Button type="submit" size="sm" disabled={!complete} className="self-start">
        Answer
      </Button>
    </form>
  )
}
