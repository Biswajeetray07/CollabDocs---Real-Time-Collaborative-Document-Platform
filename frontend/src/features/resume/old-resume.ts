import { cleanUrl } from '@/features/editor/clean-url'
import { shortLink } from './links'
import { EMAIL, findPhones, LINK } from './private-details'
import { MAX_LINKS, RESUME_LIMITS } from './types'

/*
 * Finds the name and contact details at the top of a resume pasted as text. This is done here, not
 * by the assistant, because it never gets to see them.
 */

export interface OldResume {
  fullName: string
  headline: string
  email: string
  phone: string
  city: string
  /** As they are shown: without "https://". */
  links: string[]
  /** What is left for the assistant to sort. */
  text: string
}

/** The first of these ends the part with the contact details. */
const SECTION =
  /^(?:[\p{L}&]+\s+){0,2}(?:summary|profile|objective|about(?: me)?|experience|employment|work history|education|skills|projects|certifications|achievements|awards)\s*:?$/iu
const MAX_HEAD_LINES = 10
/** Without any section to be seen. */
const HEAD_LINES = 6

/** A domain alone, such as "asharao.dev". */
const DOMAIN = /\b(?:[A-Za-z\d-]+\.)+(?:com|org|net|io|dev|me|in|co|ai|app|xyz|tech|page|site)\b/g
const SEPARATOR = /[|•·●▪◆]|\t|\s{3,}|\s[–—-]\s/
/** With a colon or nothing after it: "Mobile developer" is no label. */
const LABEL =
  /^(?:e-?mail|phone|ph|mobile|tel|cell|contact|linked ?in|github|portfolio|web ?site|address|location|city)\b\s*(?:id|no|number)?\s*(?:[:.]\s*|[\s–-]*$)/i
const DOCUMENT_TITLE = /^(?:my\s+)?(?:resume|résumé|cv|curriculum vitae)$/i
const NAME = /^\p{L}[\p{L}\p{M}.'’-]*(?:\s+\p{L}[\p{L}\p{M}.'’-]*){0,4}$/u
/** "Pune, India" or "Austin, TX 78701". */
const CITY = /^\p{L}[\p{L}\p{M}.' -]*,\s*\p{L}[\p{L}\p{M}.' -]*(?:,\s*\p{L}[\p{L}\p{M}.' -]*)?(?:\s\d{5,6})?$/u

interface Piece {
  text: string
  /** Of the line it is in. */
  line: number
  /** Its line also has an email address, phone number or link. */
  withContacts: boolean
}

/** "ASHA RAO" as "Asha Rao"; the designs print names in their own way. */
const inNameCase = (name: string) =>
  name === name.toUpperCase()
    ? name.toLowerCase().replace(/(^|[\s'’-])\p{L}/gu, (start) => start.toUpperCase())
    : name

export function readOldResume(pasted: string): OldResume {
  const lines = pasted.replace(/\r\n?/g, '\n').trim().split('\n')
  const section = lines.findIndex((line) => SECTION.test(line.trim()))
  const headLength = section === -1 ? HEAD_LINES : Math.min(section, MAX_HEAD_LINES)

  const emails: string[] = []
  const phones: string[] = []
  const links: string[] = []
  const pieces: Piece[] = []

  lines.slice(0, headLength).forEach((line, index) => {
    const take = (list: string[]) => (value: string) => {
      list.push(value)
      return '|'
    }
    let rest = line.replace(EMAIL, take(emails)).replace(LINK, take(links))
    rest = rest.replace(DOMAIN, take(links))
    for (const phone of findPhones(rest)) {
      phones.push(phone.trim())
      rest = rest.replace(phone, '|')
    }
    for (const part of rest.split(SEPARATOR)) {
      const text = part.trim().replace(LABEL, '').replace(/^[\s,;:()]+|[\s,;:()]+$/g, '')
      if (text) pieces.push({ text, line: index, withContacts: rest !== line })
    }
  })

  /** Takes the first piece like this out of the text. */
  function pick(isIt: (piece: Piece) => boolean): string {
    const at = pieces.findIndex(isIt)
    return at === -1 ? '' : pieces.splice(at, 1)[0].text
  }

  pick(({ text }) => DOCUMENT_TITLE.test(text))
  const fullName = pick(({ text }) => NAME.test(text) && text.length <= RESUME_LIMITS.fullName)
  const isCity = ({ text }: Piece) => CITY.test(text) && text.length <= RESUME_LIMITS.city
  // Beside the phone number rather than in a line of its own: that may be "Engineer, Acme".
  const city = pick((piece) => isCity(piece) && piece.withContacts) || pick(isCity)
  // Longer, it is the start of a summary.
  const isHeadline = ({ text }: Piece) =>
    text.split(/\s+/).length <= 12 && text.length <= RESUME_LIMITS.headline
  const headline = fullName ? pick(isHeadline) : ''

  const left = lines
    .slice(0, headLength)
    .map((_line, index) =>
      pieces
        .filter((piece) => piece.line === index)
        .map(({ text }) => text)
        .join(' | '),
    )
    .filter(Boolean)

  const urls = links
    .map((link) => cleanUrl(link))
    .filter((url) => typeof url === 'string' && url.length <= RESUME_LIMITS.link)
  return {
    fullName: inNameCase(fullName),
    headline,
    // Some have them at the very end instead.
    email: emails[0] ?? pasted.match(EMAIL)?.[0] ?? '',
    phone: (phones[0] ?? findPhones(pasted)[0] ?? '').trim().slice(0, RESUME_LIMITS.phone),
    city,
    links: [...new Set(urls.map((url) => shortLink(url as string)))].slice(0, MAX_LINKS),
    text: [...left, ...lines.slice(headLength)].join('\n').trim(),
  }
}
