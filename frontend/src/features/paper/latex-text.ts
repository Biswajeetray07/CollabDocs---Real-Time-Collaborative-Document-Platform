/* Plain text and addresses written for LaTeX, where many characters are commands. */

/** Square brackets too: after some commands they would be read as an option. */
const ESCAPES: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '{': '\\textbraceleft{}',
  '}': '\\textbraceright{}',
  $: '\\$',
  '&': '\\&',
  '#': '\\#',
  _: '\\_',
  '%': '\\%',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
  '`': '\\textasciigrave{}',
  '[': '{[}',
  ']': '{]}',
}

/** Characters LaTeX's fonts only have in formulas, each followed by its command. */
const SYMBOLS = new Map(
  `α alpha β beta γ gamma δ delta ε varepsilon ζ zeta η eta θ theta ι iota κ kappa λ lambda μ mu
  ν nu ξ xi π pi ρ rho σ sigma ς varsigma τ tau υ upsilon φ varphi χ chi ψ psi ω omega
  Γ Gamma Δ Delta Θ Theta Λ Lambda Ξ Xi Π Pi Σ Sigma Φ Phi Ψ Psi Ω Omega
  ≤ leq ≥ geq ≠ neq ≈ approx ≡ equiv ∼ sim ∝ propto ∞ infty ∑ sum ∏ prod ∫ int ∂ partial
  ∇ nabla √ surd ∈ in ∉ notin ⊂ subset ⊆ subseteq ∪ cup ∩ cap ∅ emptyset ∀ forall ∃ exists
  ∧ wedge ∨ vee ⋅ cdot ∗ ast → rightarrow ← leftarrow ↔ leftrightarrow ⇒ Rightarrow
  ⇐ Leftarrow ⇔ Leftrightarrow ↑ uparrow ↓ downarrow`
    .split(/\s+/)
    .flatMap((item, index, items): [string, string][] =>
      index % 2 === 0 ? [[item, `\\ensuremath{\\${items[index + 1]}}`]] : [],
    ),
)
const SYMBOL = new RegExp(`[${[...SYMBOLS.keys()].join('')}]`, 'g')

const SUBSCRIPTS = '₀₁₂₃₄₅₆₇₈₉₊₋'
const SUPERSCRIPTS = '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻'
/** What the characters of both stand for, in the same order. */
const RAISED = [...'0123456789+', '\\ensuremath{-}']

/** Text as it should be printed. Letters with accents stay as they are. */
export function latexText(text: string): string {
  return (
    text
      // Accents as part of their letter: LaTeX does not know them on their own.
      .normalize('NFC')
      // Invisible: control characters, soft hyphens and marks without width.
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u00ad\u200b\u2060\ufeff]/g, '')
      .replace(/[\t\n\r ]+/g, ' ')
      .replace(/[\u2010\u2011]/g, '-')
      .replace(/[\\{}$&#_%~^`[\]]/g, (character) => ESCAPES[character])
      // Twice in a row these would become another character: a dash or a quotation mark.
      .replace(/([-<>,'])(?=\1)/g, '$1{}')
      .replaceAll('\u00a0', '~')
      .replace(/[\u2009\u202f]/g, '\\,')
      .replaceAll('−', '\\ensuremath{-}')
      .replace(SYMBOL, (character) => SYMBOLS.get(character) ?? character)
      .replace(/[₀-₉₊₋]+/g, (part) => `\\textsubscript{${plainDigits(part, SUBSCRIPTS)}}`)
      .replace(/[⁰¹²³⁴-⁹⁺⁻]+/g, (part) => `\\textsuperscript{${plainDigits(part, SUPERSCRIPTS)}}`)
  )
}

const plainDigits = (part: string, from: string) =>
  [...part].map((character) => RAISED[from.indexOf(character)]).join('')

/** Characters that text can have but formulas write as a command. */
const MATH_CHARACTERS: Record<string, string> = {
  '−': '-',
  '×': '\\times',
  '÷': '\\div',
  '±': '\\pm',
  '·': '\\cdot',
  '…': '\\ldots',
  '′': "'",
  '°': '^\\circ',
}

/** A formula, without the signs around it. What KaTeX also reads as a character becomes LaTeX. */
export const latexMath = (latex: string) =>
  latex
    .replace(/[−×÷±·…′°]/g, (character) => `${MATH_CHARACTERS[character]} `)
    .replace(SYMBOL, (character) => SYMBOLS.get(character) ?? character)
    .replace(/[₀-₉₊₋]+/g, (part) => `_{${plainDigits(part, SUBSCRIPTS)}}`)
    .replace(/[⁰¹²³⁴-⁹⁺⁻]+/g, (part) => `^{${plainDigits(part, SUPERSCRIPTS)}}`)

/** Pages or a range of them: "436-444" as "436--444", which prints the right dash. */
export const latexRange = (range: string) =>
  range
    .split(/\s*[-–—]+\s*/)
    .map(latexText)
    .join('--')

/** An address without the characters that would end or break a LaTeX command. */
export const plainUrl = (url: string) =>
  url.replace(/[^\x21-\x7e]|[\\{}^]/gu, (character) => encodeURIComponent(character))

/** An address inside \href or \url. */
export const latexUrl = (url: string) => plainUrl(url).replace(/[%#&]/g, '\\$&')

// ── For the list of sources ─────────────────────────────────────────────────

/** The commands that put an accent on a letter. */
const ACCENTS: Record<string, string> = {
  '\u0300': '`',
  '\u0301': "'",
  '\u0302': '^',
  '\u0303': '~',
  '\u0304': '=',
  '\u0306': 'u',
  '\u0307': '.',
  '\u0308': '"',
  '\u030a': 'r',
  '\u030b': 'H',
  '\u030c': 'v',
  '\u0323': 'd',
  '\u0327': 'c',
  '\u0328': 'k',
}

const LETTERS: Record<string, string> = {
  ß: 'ss',
  ø: 'o',
  Ø: 'O',
  æ: 'ae',
  Æ: 'AE',
  œ: 'oe',
  Œ: 'OE',
  ł: 'l',
  Ł: 'L',
  đ: 'dj',
  Đ: 'DJ',
  ð: 'dh',
  Ð: 'DH',
  þ: 'th',
  Þ: 'TH',
  ı: 'i',
}

/**
 * Text for BibTeX. It is older than Unicode and would cut "É" in half when it shortens "Émile" to
 * its first letter, so accents are written as commands.
 */
export function bibText(text: string): string {
  return latexText(text)
    .normalize('NFD')
    .replace(/([a-z])([\u0300-\u036f]+)/gi, (whole, letter: string, marks: string) => {
      if ([...marks].some((mark) => !(mark in ACCENTS))) return whole
      return `{${[...marks].reduce((inner, mark) => `\\${ACCENTS[mark]}{${inner}}`, letter)}}`
    })
    .replace(/[ßøØæÆœŒłŁđĐðÐþÞı]/g, (letter) => `{\\${LETTERS[letter]}}`)
    .normalize('NFC')
}
