import { z } from 'zod';

/** The ways to cut a part out of a longer text, in plain words. */
export const EXTRACT_MODES = [
  'number',
  'after',
  'before',
  'between',
  'characters',
  'last',
  'pattern',
] as const;
export type ExtractMode = (typeof EXTRACT_MODES)[number];

export const ExtractSchema = z.object({
  mode: z.enum(EXTRACT_MODES),
  /** The phrase for after and before, the first phrase for between, the regular expression for pattern. */
  text: z.string().max(300).default(''),
  /** The second phrase for between. */
  endText: z.string().max(300).default(''),
  /** For characters: the first and last character to keep, counting from 1. */
  from: z.number().int().min(1).max(100_000).optional(),
  to: z.number().int().min(1).max(100_000).optional(),
  /** For last: how many characters to keep from the end. */
  count: z.number().int().min(1).max(100_000).optional(),
});
export type ExtractChoice = z.output<typeof ExtractSchema>;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** What every mode needs filled in, as a plain sentence; empty when the choice is complete. */
export function extractProblem(e: ExtractChoice): string {
  switch (e.mode) {
    case 'number':
      return '';
    case 'after':
    case 'before':
      return e.text ? '' : 'Type the phrase to look for.';
    case 'between':
      return e.text && e.endText ? '' : 'Type both phrases.';
    case 'characters':
      return e.from && e.to && e.to >= e.from
        ? ''
        : 'Choose the first and last character; the last must not come before the first.';
    case 'last':
      return e.count ? '' : 'Choose how many characters to keep.';
    case 'pattern': {
      if (!e.text) return 'Type the pattern.';
      try {
        new RegExp(e.text);
        return '';
      } catch {
        return 'The pattern is not valid. Check the brackets and slashes, or choose an easier option.';
      }
    }
  }
}

/** Every choice becomes one regular expression and the number of the group that holds the answer. */
export function extractRegex(e: ExtractChoice): { source: string; group: number } {
  switch (e.mode) {
    case 'number':
      return { source: '-?\\d+(?:[.,]\\d+)*', group: 0 };
    case 'after':
      return { source: `${escapeRegExp(e.text)}([\\s\\S]*)`, group: 1 };
    case 'before':
      return { source: `([\\s\\S]*?)${escapeRegExp(e.text)}`, group: 1 };
    case 'between':
      return {
        source: `${escapeRegExp(e.text)}([\\s\\S]*?)${escapeRegExp(e.endText)}`,
        group: 1,
      };
    case 'characters': {
      const from = e.from ?? 1;
      const len = Math.max(1, (e.to ?? from) - from + 1);
      return { source: `^[\\s\\S]{${String(from - 1)}}([\\s\\S]{1,${String(len)}})`, group: 1 };
    }
    case 'last':
      return { source: `([\\s\\S]{1,${String(e.count ?? 1)}})$`, group: 1 };
    case 'pattern': {
      // A pattern with a group keeps the group; without one it keeps the whole match.
      const hasGroup = /(^|[^\\])\((?!\?)/.test(e.text);
      return { source: e.text, group: hasGroup ? 1 : 0 };
    }
  }
}

/** The part of `input` the choice describes, trimmed, or null when nothing matches. */
export function extractPart(input: string, e: ExtractChoice): string | null {
  const { source, group } = extractRegex(e);
  const m = new RegExp(source).exec(input);
  if (!m) return null;
  return (m[group] ?? m[0]).trim();
}

/** For example: the text after "order number". Used in step descriptions. */
export function describeExtract(e: ExtractChoice): string {
  switch (e.mode) {
    case 'number':
      return 'the first number';
    case 'after':
      return `the text after "${e.text}"`;
    case 'before':
      return `the text before "${e.text}"`;
    case 'between':
      return `the text between "${e.text}" and "${e.endText}"`;
    case 'characters':
      return `characters ${String(e.from ?? 1)} to ${String(e.to ?? e.from ?? 1)}`;
    case 'last':
      return `the last ${String(e.count ?? 1)} characters`;
    case 'pattern':
      return `what the pattern ${e.text} matches`;
  }
}
