import type { PaperSourceInput } from "./paper.validator.js";

/** Only letters and digits, in lower case and without accents: how a title is typed varies. */
const lettersOf = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]/gu, "")
    .toLowerCase();

/** Without what comes after the first colon. */
const mainTitle = (title: string) => title.replace(/:.*$/s, "");

/** Whether both name the same work; one of them may leave out the subtitle. */
export function isSameTitle(a: string, b: string): boolean {
  const [fullA, fullB] = [lettersOf(a), lettersOf(b)];
  if (!fullA || !fullB) return false;
  return fullA === fullB || lettersOf(mainTitle(a)) === fullB || lettersOf(mainTitle(b)) === fullA;
}

const surnameOf = (author: string | undefined) => lettersOf(author?.split(",")[0] ?? "");

/** Whether one of the authors has this surname. True if there is nothing to compare. */
export function hasAuthor(authors: readonly string[], author: string | undefined): boolean {
  const surname = surnameOf(author);
  return !surname || authors.length === 0 || authors.some((name) => surnameOf(name) === surname);
}

/** Whether two sources are the same work: by their DOIs, or else by title, first author and year. */
export function isSameSource(a: PaperSourceInput, b: PaperSourceInput): boolean {
  if (a.doi && b.doi) return a.doi.toLowerCase() === b.doi.toLowerCase();
  return (
    lettersOf(a.title) === lettersOf(b.title) &&
    surnameOf(a.authors[0]) === surnameOf(b.authors[0]) &&
    a.year === b.year
  );
}
