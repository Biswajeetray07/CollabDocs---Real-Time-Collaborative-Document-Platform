/*
 * Email addresses, phone numbers and links in what is sent about a resume. The assistant gets a
 * mark like "[email 1]" in their place, and the marks in its answer become the details again.
 */

export const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*/g
/**
 * Without "https://" only with something after the domain, and its ending in small letters:
 * "Node.js/Express" and "ASP.NET/C#" are no addresses.
 */
export const LINK =
  /(?:[Hh]ttps?:\/\/|[Ww]ww\.|(?:[A-Za-z\d-]+\.)+(?:com|org|net|io|dev|me|in|co|ai|app|edu|info|xyz|tech|page|site|uk|us|de|ca|au)\/)[^\s<>()[\]"'|]*[^\s<>()[\]"'|.,;:!?]/g
const NUMBER = /(?<![\w.])\+?\(?\d[\d \t().-]{7,}\d(?!\w)/g
const TWO_YEARS = /\b(19|20)\d{2}\b.*\b(19|20)\d{2}\b/

const MARK = /\[(?:email|phone|link) \d+\]/g

function isPhone(text: string): boolean {
  const digits = text.replace(/\D/g, '').length
  return digits >= 9 && digits <= 15 && !TWO_YEARS.test(text)
}

export const findPhones = (text: string): string[] => (text.match(NUMBER) ?? []).filter(isPhone)

/** The details hidden in one conversation: the same one always gets the same mark. */
export class PrivateDetails {
  private readonly marks = new Map<string, string>()
  private readonly values = new Map<string, string>()

  hide(text: string): string {
    return text
      .replace(EMAIL, (email) => this.markFor('email', email))
      .replace(LINK, (link) => this.markFor('link', link))
      .replace(NUMBER, (number) => (isPhone(number) ? this.markFor('phone', number) : number))
  }

  /** Marks it does not know stay as they are. */
  restore(text: string): string {
    return text.replace(MARK, (mark) => this.values.get(mark) ?? mark)
  }

  private markFor(kind: 'email' | 'phone' | 'link', value: string): string {
    const known = this.marks.get(value)
    if (known) return known
    const mark = `[${kind} ${this.values.size + 1}]`
    this.marks.set(value, mark)
    this.values.set(mark, value)
    return mark
  }
}
