import type { HelpCategoryId, HelpFaqEntry, Localized } from './types.ts';

/**
 * Free-text FAQ search: deterministic keyword scoring over the curated entries. No model, no network, no
 * randomness -- the same words always rank the same entries in the same order.
 *
 * Both languages are searched whichever language the Staff UI is in (a user may type English in the Arabic UI and
 * the other way round); the ANSWER is always shown in the UI language.
 */

const MAX_QUERY_LENGTH = 200;
/** Below this score a result is noise (a single stray word of an answer), not a match. */
export const MIN_MATCH_SCORE = 4;
export const MAX_RESULTS = 3;

const ARABIC_DIACRITICS = /[\u064B-\u065F\u0670\u0640]/g;
const ARABIC_INDIC_DIGITS = /[\u0660-\u0669]/g;

/**
 * Lower-cases, strips Arabic marks (tashkeel, tatweel), folds the usual Arabic spelling variants (alef forms,
 * ya / alef maqsura, ta marbuta), folds Arabic-Indic digits to Latin ones and turns punctuation into spaces.
 */
export function normalizeText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(ARABIC_DIACRITICS, '')
    .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .replace(/[\u0624]/g, '\u0648')
    .replace(/[\u0626]/g, '\u064A')
    .replace(ARABIC_INDIC_DIGITS, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ARABIC_LETTER = /[\u0600-\u06FF]/;
const ARABIC_PREFIXES = ['وال', 'بال', 'كال', 'فال', 'لل', 'ال'];

/** A light, SYMMETRIC stem (the same function runs on the query and on the keywords, so it only has to be consistent). */
function stem(token: string): string {
  if (ARABIC_LETTER.test(token)) {
    for (const prefix of ARABIC_PREFIXES) {
      if (token.startsWith(prefix) && token.length - prefix.length >= 3) return token.slice(prefix.length);
    }
    return token;
  }
  let result = token;
  if (result.length > 4 && result.endsWith('ies')) result = `${result.slice(0, -3)}y`;
  else if (result.length > 5 && result.endsWith('ing')) result = result.slice(0, -3);
  else if (result.length > 4 && result.endsWith('ed')) result = result.slice(0, -2);
  else if (result.length > 3 && result.endsWith('s') && !result.endsWith('ss')) result = result.slice(0, -1);
  // "adding" -> "add", "set" and "setting" -> "set": drop one letter of a doubled final consonant.
  if (result.length > 2 && result[result.length - 1] === result[result.length - 2] && !/[aeiou]/.test(result[result.length - 1])) {
    result = result.slice(0, -1);
  }
  return result;
}

const STOPWORDS_EN = [
  'a', 'an', 'the', 'is', 'are', 'was', 'be', 'do', 'does', 'did', 'i', 'me', 'my', 'we', 'you', 'your', 'it',
  'to', 'of', 'in', 'on', 'at', 'for', 'and', 'or', 'with', 'from', 'by', 'as', 'this', 'that', 'there',
  'how', 'what', 'where', 'when', 'why', 'which', 'who', 'can', 'could', 'should', 'would', 'will', 'want',
  'need', 'please', 'help', 'about', 'get', 'use', 'make', 'tell', 'show', 'not', 'no', 'if', 'so', 'then',
];
const STOPWORDS_AR = [
  'في', 'من', 'على', 'الى', 'الي', 'عن', 'مع', 'هل', 'ما', 'ماذا', 'كيف', 'اين', 'متي', 'لماذا', 'لما', 'هو', 'هي',
  'انا', 'انت', 'لي', 'لا', 'و', 'او', 'ان', 'هذا', 'هذه', 'ده', 'دي', 'ايه', 'ازاي', 'فين', 'عايز', 'عاوز',
  'اريد', 'اعمل', 'اقدر', 'ممكن', 'لو', 'يعني', 'بتاع', 'بتاعي', 'يمكنني', 'يمكن', 'حتي', 'كل', 'اي',
];
const STOPWORDS = new Set([...STOPWORDS_EN, ...STOPWORDS_AR].map((word) => normalizeText(word)));

/** The content words of a text: normalised, stop words removed, stemmed. */
export function contentTokens(text: string): string[] {
  const normalized = normalizeText(text.slice(0, MAX_QUERY_LENGTH * 4));
  if (normalized === '') return [];
  return normalized
    .split(' ')
    .filter((token) => token !== '' && !STOPWORDS.has(token))
    .map(stem)
    .filter((token) => token !== '');
}

function tokensMatch(a: string, b: string): boolean {
  if (a === b) return true;
  // A shared prefix of at least four letters ("categor" / "category"), so a half-typed word still finds its entry.
  const shortest = Math.min(a.length, b.length);
  return shortest >= 4 && (a.startsWith(b) || b.startsWith(a));
}

function hasToken(tokens: readonly string[], wanted: string): boolean {
  return tokens.some((token) => tokensMatch(token, wanted));
}

interface IndexedEntry {
  entry: HelpFaqEntry;
  keywordPhrases: { tokens: string[]; text: string }[];
  questionTokens: string[];
  answerTokens: string[];
}

const INDEX_CACHE = new WeakMap<readonly HelpFaqEntry[], IndexedEntry[]>();

function both(value: Localized): string[] {
  return [value.en, value.ar];
}

function indexEntries(entries: readonly HelpFaqEntry[]): IndexedEntry[] {
  const cached = INDEX_CACHE.get(entries);
  if (cached) return cached;
  const indexed = entries.map((entry) => ({
    entry,
    keywordPhrases: [...entry.keywords.en, ...entry.keywords.ar]
      .map((phrase) => ({ tokens: contentTokens(phrase), text: normalizeText(phrase) }))
      .filter((phrase) => phrase.tokens.length > 0),
    questionTokens: both(entry.question).flatMap(contentTokens),
    answerTokens: entry.answer.flatMap((paragraph) => both(paragraph).flatMap(contentTokens)),
  }));
  INDEX_CACHE.set(entries, indexed);
  return indexed;
}

export interface SearchHit {
  entry: HelpFaqEntry;
  score: number;
}

export interface SearchOptions {
  /** The categories of the page the user is on: they break ties between otherwise equal answers. */
  pageTopics?: readonly HelpCategoryId[];
  limit?: number;
}

/** Ranked matches, best first; ties keep the order of `entries`. Empty when nothing reaches `MIN_MATCH_SCORE`. */
export function searchFaq(
  query: string,
  entries: readonly HelpFaqEntry[],
  options: SearchOptions = {},
): SearchHit[] {
  const queryText = normalizeText(query.slice(0, MAX_QUERY_LENGTH));
  const queryTokens = contentTokens(query.slice(0, MAX_QUERY_LENGTH));
  if (queryTokens.length === 0) return [];
  const topics = options.pageTopics ?? [];

  const hits: (SearchHit & { order: number })[] = [];
  indexEntries(entries).forEach((indexed, order) => {
    // The best keyword phrase counts in full; each further phrase only adds a little (capped), so an entry with a
    // long keyword list cannot outrank a better match just by listing more words.
    let best = 0;
    let matched = 0;
    for (const phrase of indexed.keywordPhrases) {
      if (!phrase.tokens.every((token) => hasToken(queryTokens, token))) continue;
      const n = phrase.tokens.length;
      // The words of a phrase side by side (in any order) are strong evidence; the same words scattered across a
      // long question only count a little ("new product ... my menu" is not the keyword "new menu").
      const together =
        n === 1 ||
        queryTokens.some((_, start) => {
          const window = queryTokens.slice(start, start + n);
          return window.length === n && phrase.tokens.every((token) => hasToken(window, token));
        });
      let phraseScore = together ? 4 + 2 * (n - 1) : 1.5 * n;
      if (together && n > 1 && queryText.includes(phrase.text)) phraseScore += 2;
      best = Math.max(best, phraseScore);
      matched += 1;
    }
    let score = best + (matched > 1 ? Math.min(matched - 1, 3) : 0);
    let questionHits = 0;
    let answerHits = 0;
    let covered = 0;
    const uniqueTokens = [...new Set(queryTokens)];
    for (const token of uniqueTokens) {
      const inQuestion = hasToken(indexed.questionTokens, token);
      const inKeywords = indexed.keywordPhrases.some((phrase) => hasToken(phrase.tokens, token));
      const inAnswer = hasToken(indexed.answerTokens, token);
      if (inQuestion) questionHits += 1;
      else if (inAnswer) answerHits += 1;
      if (inQuestion || inKeywords || inAnswer) covered += 1;
    }
    // A longer question must be at least partly explained by the entry's own words: one stray word ("price" in
    // "dollar price today") is not a match.
    if (uniqueTokens.length >= 4 && covered / uniqueTokens.length < 0.3) return;
    score += 2 * questionHits + Math.min(answerHits * 0.5, 1.5);
    // Every word of the query is in the entry's own question: it is asking exactly that.
    if (questionHits === uniqueTokens.length) score += 2;
    if (score >= MIN_MATCH_SCORE && topics.includes(indexed.entry.category)) score += 1.5;
    if (score >= MIN_MATCH_SCORE) hits.push({ entry: indexed.entry, score, order });
  });

  return hits
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, options.limit ?? MAX_RESULTS)
    .map(({ entry, score }) => ({ entry, score }));
}
