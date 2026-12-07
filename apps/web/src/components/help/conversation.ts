import type { HelpCategoryId } from '../../lib/help/types';

/**
 * The conversation is stored as DATA (which entry, which query), never as rendered text, so switching the Staff
 * language or moving to another page re-renders every answer in the current language and the current context.
 */
export type ChatMessage =
  | { id: number; role: 'user'; text: string }
  | { id: number; role: 'assistant'; kind: 'answer'; entryId: string }
  | { id: number; role: 'assistant'; kind: 'fallback'; query: string }
  | { id: number; role: 'assistant'; kind: 'topic'; category: HelpCategoryId }
  | { id: number; role: 'assistant'; kind: 'related'; entryIds: string[] };
