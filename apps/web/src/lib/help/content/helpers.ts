import type { HelpNote, Localized } from '../types.ts';

/** Authoring shorthand: one text, both languages. */
export function L(en: string, ar: string): Localized {
  return { en, ar };
}

export function info(en: string, ar: string): HelpNote {
  return { tone: 'info', text: { en, ar } };
}

export function warning(en: string, ar: string): HelpNote {
  return { tone: 'warning', text: { en, ar } };
}
