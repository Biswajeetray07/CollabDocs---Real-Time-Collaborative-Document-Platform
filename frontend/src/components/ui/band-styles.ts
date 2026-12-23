/*
 * The open band between a document's title and its sheet (PRD, paper, blog post, resume): what
 * the document is, as a few facts side by side, with a thin line below them.
 */

/** The row of facts. */
export const bandRow = 'flex flex-wrap items-start gap-x-8 gap-y-3 border-b border-line pb-3'

/** One fact: a small label with its value or control below it. */
export const factStyles = 'flex min-w-0 flex-col gap-1 text-small font-medium text-ink-muted'

/** A fact's value, as high as a control so the facts line up. */
export const factValue = 'flex min-h-8 items-center text-ui font-normal text-ink-strong'

/**
 * What was settled (approved, published), pressed on like a stamp: the one coral mark on the
 * page.
 */
export const stampStyles =
  '-rotate-3 rounded-field border-2 border-brand-deep px-2.5 py-0.5 font-display text-subheading font-extrabold text-brand-deep select-none'

/** A fact's small control: a menu or a date. */
export const factControl =
  'h-8 rounded-field bg-canvas text-ui font-normal text-ink-strong ring-1 ring-inset ring-line hover:ring-line-strong focus-visible:ring-sky disabled:opacity-60'
