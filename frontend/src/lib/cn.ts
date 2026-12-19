/**
 * Joins class names, skipping falsy values: cn("a", isActive && "b", undefined) -> "a b".
 *
 * It does not resolve conflicting Tailwind classes, so a component's `className` prop is meant
 * for layout (margin, width, placement), not for overriding the component's own styles.
 */
export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ')
}
