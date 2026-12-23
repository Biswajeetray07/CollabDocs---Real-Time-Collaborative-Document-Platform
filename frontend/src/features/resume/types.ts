/** What a resume has beside its text (backend resume.repository.ts). Never sent to the assistant. */
export interface ResumeDetails {
  fullName: string
  /** What they do, printed under the name. */
  headline: string
  email: string
  phone: string
  city: string
  /** Whole web addresses, in the order they are printed. */
  links: string[]
  design: 'CLASSIC' | 'MODERN' | 'COMPACT'
  style: ResumeStyle
  paperSize: 'A4' | 'LETTER'
}

/** What someone changed about the design; what is left out stays as the design has it. */
export interface ResumeStyle {
  /** As in "#1d4ed8". */
  accent?: string
  font?: 'TIMES' | 'GEORGIA' | 'GARAMOND' | 'ARIAL' | 'SOURCE_SANS' | 'LATO'
  /** Of the text, in points; everything else grows with it. */
  size?: number
  spacing?: 'TIGHT' | 'ROOMY'
  margins?: 'NARROW' | 'MEDIUM' | 'WIDE'
}

/** The server keeps to the same limits (backend resume.validator.ts). */
export const RESUME_LIMITS = {
  fullName: 100,
  headline: 150,
  email: 254,
  phone: 40,
  city: 100,
  link: 200,
}
export const MAX_LINKS = 6
