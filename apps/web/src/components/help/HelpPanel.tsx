'use client';

import Link from 'next/link';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type FormEvent,
  type SetStateAction,
} from 'react';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { IconArrowRight, IconClose } from '../staff/icons';
import { useStaffI18n } from '../../lib/i18n/client';
import { HELP_CATEGORIES, HELP_ENTRIES, helpEntryById } from '../../lib/help/content';
import { entriesOfCategory, resolveAnswer, suggestedQuestions } from '../../lib/help/engine';
import { resolveHelpPage } from '../../lib/help/page-context';
import { searchFaq } from '../../lib/help/search';
import { isRestaurantOperational, type HelpAccess, type HelpCategoryId, type HelpContext, type HelpFaqEntry } from '../../lib/help/types';
import type { ChatMessage } from './conversation';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const chipClass = 'h-auto min-h-11 justify-start whitespace-normal px-3 py-2 text-start leading-snug';

interface HelpPanelProps {
  panelId: string;
  restaurantId: string;
  access: HelpAccess;
  pathname: string;
  messages: ChatMessage[];
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
  onClose: (options?: { restoreFocus?: boolean }) => void;
}

/**
 * The chat. A modal dialog on every width (a bottom sheet on phones, a card in the inline-end corner on large
 * screens): focus moves in when it opens, Tab stays inside, Escape / the close button / the backdrop dismiss it, and
 * focus returns to what opened it. All colours come from the Staff design tokens, so it follows the active theme.
 */
export function HelpPanel({ panelId, restaurantId, access, pathname, messages, setMessages, onClose }: HelpPanelProps) {
  const { t, locale } = useStaffI18n();
  const titleId = useId();
  const inputId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  /** Set by a handler, consumed after the render that shows the new messages. */
  const pending = useRef<{ scrollTo: number; focusTo: number } | null>(null);

  const base = `/staff/restaurants/${restaurantId}`;
  const page = useMemo(() => resolveHelpPage(pathname, base), [pathname, base]);
  const context = useMemo<HelpContext>(() => ({ locale, access, page }), [locale, access, page]);

  /* ------------------------------------------------------------ dialog behaviour */

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panelRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusables = Array.from(panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (!panelRef.current?.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && (active === first || active === panelRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  /* ------------------------------------------------------------ conversation */

  const push = useCallback(
    (build: (firstId: number) => ChatMessage[]) => {
      setMessages((current) => {
        const firstId = (current.length > 0 ? current[current.length - 1].id : 0) + 1;
        const added = build(firstId);
        const firstAssistant = added.find((message) => message.role === 'assistant');
        pending.current = { scrollTo: firstId, focusTo: (firstAssistant ?? added[0]).id };
        return [...current, ...added];
      });
    },
    [setMessages],
  );

  const askEntry = useCallback(
    (entry: HelpFaqEntry) => {
      push((id) => [
        { id, role: 'user', text: entry.question[locale] },
        { id: id + 1, role: 'assistant', kind: 'answer', entryId: entry.id },
      ]);
    },
    [push, locale],
  );

  const askTopic = useCallback(
    (category: HelpCategoryId) => {
      const label = HELP_CATEGORIES.find((item) => item.id === category)?.label[locale] ?? category;
      push((id) => [
        { id, role: 'user', text: label },
        { id: id + 1, role: 'assistant', kind: 'topic', category },
      ]);
    },
    [push, locale],
  );

  const submitQuery = useCallback(
    (raw: string) => {
      const text = raw.trim().slice(0, 200);
      if (text === '') return;
      const hits = searchFaq(text, HELP_ENTRIES, { pageTopics: page.topics });
      push((id) => {
        const messagesOut: ChatMessage[] = [{ id, role: 'user', text }];
        if (hits.length === 0) {
          messagesOut.push({ id: id + 1, role: 'assistant', kind: 'fallback', query: text });
        } else {
          messagesOut.push({ id: id + 1, role: 'assistant', kind: 'answer', entryId: hits[0].entry.id });
          if (hits.length > 1) {
            messagesOut.push({
              id: id + 2,
              role: 'assistant',
              kind: 'related',
              entryIds: hits.slice(1).map((hit) => hit.entry.id),
            });
          }
        }
        return messagesOut;
      });
      setQuery('');
    },
    [push, page.topics],
  );

  // After new messages: show the start of the new exchange; if the control that was used has gone, keep focus
  // inside the dialog by moving it to the new answer (the log region announces it to screen readers as well).
  useEffect(() => {
    const target = pending.current;
    if (!target) return;
    pending.current = null;
    const panel = panelRef.current;
    if (!panel) return;
    // Scroll ONLY the conversation: `scrollIntoView` would also scroll the (overflow-hidden) dialog and push its
    // header out of sight.
    const thread = panel.querySelector<HTMLElement>('[data-help-thread]');
    const start = panel.querySelector<HTMLElement>(`[data-message-id="${target.scrollTo}"]`);
    if (thread && start) {
      thread.scrollTop += start.getBoundingClientRect().top - thread.getBoundingClientRect().top - 8;
    }
    if (!panel.contains(document.activeElement) || document.activeElement === panel) {
      panel.querySelector<HTMLElement>(`[data-message-id="${target.focusTo}"]`)?.focus({ preventScroll: true });
    }
  }, [messages]);

  // Follow-ups belong to the latest answer (a "related answers" message after it does not replace them).
  let lastAnswer: ChatMessage | undefined;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const candidate = messages[index];
    if (candidate.role === 'assistant' && candidate.kind === 'related') continue;
    lastAnswer = candidate;
    break;
  }
  const lastEntry =
    lastAnswer?.role === 'assistant' && lastAnswer.kind === 'answer' ? helpEntryById(lastAnswer.entryId) : undefined;
  const followUps = (lastEntry?.followUps ?? [])
    .map((id) => helpEntryById(id))
    .filter((entry): entry is HelpFaqEntry => entry !== undefined);
  const trayEntries = followUps.length > 0 ? followUps : suggestedQuestions(HELP_ENTRIES, context);
  const trayHeading = followUps.length > 0 ? t('help.followUps') : t('help.suggested');

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitQuery(query);
  }

  const pageName = page.labelKey ? t(page.labelKey) : null;

  return (
    <div className="fixed inset-0 z-[70] print:hidden">
      <button
        type="button"
        tabIndex={-1}
        aria-label={t('help.close')}
        className="absolute inset-0 h-full w-full cursor-default bg-foreground/50 lg:bg-foreground/10"
        onClick={() => onClose()}
      />
      <div
        ref={panelRef}
        id={panelId}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-help-panel
        className="absolute inset-x-0 bottom-0 mx-auto flex h-[min(90dvh,44rem)] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-border bg-card text-foreground shadow-2xl outline-none lg:inset-x-auto lg:end-6 lg:bottom-6 lg:mx-0 lg:h-[min(40rem,calc(100dvh-3rem))] lg:w-[26rem] lg:rounded-2xl"
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-4 py-3">
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-bold leading-tight">
              {t('help.title')}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{t('help.subtitle')}</p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {pageName ? <Badge variant="primary">{t('help.here', { page: pageName })}</Badge> : null}
              {isRestaurantOperational(access) ? null : (
                <span data-help-restaurant-status={access.restaurantStatus}>
                  <Badge variant="warning">
                    {t(access.restaurantStatus === 'SUSPENDED' ? 'help.status.SUSPENDED' : 'help.status.INACTIVE')}
                  </Badge>
                </span>
              )}
              <Badge variant="neutral">{access.allBranches ? t('help.scope.all') : t('help.scope.limited')}</Badge>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            onClick={() => onClose()}
            aria-label={t('help.close')}
            className="size-11 shrink-0 p-0"
          >
            <IconClose className="size-5" />
          </Button>
        </header>

        <div
          role="region"
          aria-label={t('help.title')}
          tabIndex={0}
          data-help-thread
          className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-3 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <div className="max-w-[92%] rounded-2xl rounded-ss-sm bg-muted px-3.5 py-2.5 text-sm leading-relaxed">
            <p>{t('help.welcome')}</p>
            <p className="mt-1.5 text-xs text-muted-foreground">{t('help.readOnlyNote')}</p>
          </div>

          {/* Only the messages are announced; the suggestion lists below them change quietly. */}
          <div role="log" aria-label={t('help.conversation')} aria-live="polite" className="space-y-3">
            {messages.map((message) => (
              <MessageView
                key={message.id}
                message={message}
                context={context}
                restaurantId={restaurantId}
                onAskEntry={askEntry}
                onNavigate={() => onClose({ restoreFocus: false })}
              />
            ))}
          </div>

          <section aria-labelledby={`${panelId}-tray`} data-help-tray>
            <h3 id={`${panelId}-tray`} className="mb-1.5 text-xs font-semibold text-muted-foreground">
              {trayHeading}
            </h3>
            <ul className="flex flex-col gap-1.5">
              {trayEntries.map((entry) => (
                <li key={entry.id}>
                  <Button
                    type="button"
                    variant="secondary"
                    className={`${chipClass} w-full`}
                    data-help-question={entry.id}
                    onClick={() => askEntry(entry)}
                  >
                    {entry.question[locale]}
                  </Button>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby={`${panelId}-topics`} data-help-topics>
            <h3 id={`${panelId}-topics`} className="mb-1.5 text-xs font-semibold text-muted-foreground">
              {t('help.topics')}
            </h3>
            <ul aria-label={t('help.topicsAria')} className="flex flex-wrap gap-1.5">
              {HELP_CATEGORIES.map((category) => (
                <li key={category.id}>
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-11 rounded-full px-3.5"
                    data-help-topic={category.id}
                    onClick={() => askTopic(category.id)}
                  >
                    {category.label[locale]}
                  </Button>
                </li>
              ))}
            </ul>
          </section>

          {messages.length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              className="min-h-11"
              onClick={() => {
                pending.current = null;
                setMessages([]);
                panelRef.current?.querySelector<HTMLElement>('input')?.focus();
              }}
            >
              {t('help.startOver')}
            </Button>
          ) : null}
        </div>

        <form
          onSubmit={onSubmit}
          role="search"
          className="flex shrink-0 items-end gap-2 border-t border-border bg-card px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
        >
          <div className="min-w-0 flex-1">
            <label htmlFor={inputId} className="sr-only">
              {t('help.searchLabel')}
            </label>
            <Input
              id={inputId}
              type="text"
              dir="auto"
              value={query}
              maxLength={200}
              autoComplete="off"
              enterKeyHint="send"
              placeholder={t('help.searchPlaceholder')}
              onChange={(event) => setQuery(event.target.value)}
              className="h-11 text-base lg:text-sm"
            />
          </div>
          <Button type="submit" className="h-11 shrink-0 px-4">
            {t('help.send')}
          </Button>
        </form>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ one message */

function MessageView({
  message,
  context,
  restaurantId,
  onAskEntry,
  onNavigate,
}: {
  message: ChatMessage;
  context: HelpContext;
  restaurantId: string;
  onAskEntry: (entry: HelpFaqEntry) => void;
  onNavigate: () => void;
}) {
  const { t, locale } = useStaffI18n();

  if (message.role === 'user') {
    return (
      <div className="flex justify-end" data-message-id={message.id} tabIndex={-1}>
        <p
          dir="auto"
          className="max-w-[88%] break-words rounded-2xl rounded-ee-sm bg-primary px-3.5 py-2 text-sm text-primary-foreground"
        >
          <span className="sr-only">{t('help.you')}: </span>
          {message.text}
        </p>
      </div>
    );
  }

  const bubble =
    'max-w-[92%] break-words rounded-2xl rounded-ss-sm bg-muted px-3.5 py-2.5 text-sm leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring';

  if (message.kind === 'answer') {
    const entry = helpEntryById(message.entryId);
    if (!entry) return null;
    const answer = resolveAnswer(entry, context, restaurantId, (key) => t(key));
    return (
      <div className={bubble} data-message-id={message.id} data-help-answer={entry.id} tabIndex={-1}>
        <span className="sr-only">{t('help.assistant')}: </span>
        {answer.paragraphs.map((paragraph, index) => (
          <p key={index} className={index > 0 ? 'mt-2' : ''}>
            {paragraph}
          </p>
        ))}
        {answer.notes.map((note, index) => (
          <p
            key={index}
            role="note"
            data-help-note={note.tone}
            className={`mt-2 rounded-lg border px-2.5 py-2 text-foreground ${
              note.tone === 'warning' ? 'border-warning/40 bg-warning-soft' : 'border-info/30 bg-info-soft'
            }`}
          >
            <span className="font-semibold">
              {t(note.tone === 'warning' ? 'help.notePrefix.warning' : 'help.notePrefix.info')}
            </span>{' '}
            {note.text}
          </p>
        ))}
        {answer.actions.length > 0 ? (
          <div role="group" aria-label={t('help.actionsAria')} className="mt-3 flex flex-col gap-1.5">
            {answer.actions.map((action) => (
              <Button key={action.destination} asChild variant="primary" className="h-auto min-h-11 justify-between whitespace-normal py-2 text-start">
                <Link href={action.href} data-help-action={action.destination} onClick={onNavigate}>
                  <span>{action.isPageName ? t('help.goTo', { page: action.label }) : action.label}</span>
                  <IconArrowRight className="size-4 shrink-0 rtl:rotate-180" />
                </Link>
              </Button>
            ))}
          </div>
        ) : null}
        {answer.unavailable.length > 0 ? (
          <ul className="mt-2 space-y-1 text-xs text-muted-foreground" data-help-unavailable>
            {answer.unavailable.map((item) => (
              <li key={item.destination}>{item.text}</li>
            ))}
          </ul>
        ) : null}
      </div>
    );
  }

  if (message.kind === 'topic') {
    const category = HELP_CATEGORIES.find((item) => item.id === message.category);
    const entries = entriesOfCategory(HELP_ENTRIES, message.category, context);
    return (
      <div className={bubble} data-message-id={message.id} data-help-topic-answer={message.category} tabIndex={-1}>
        <span className="sr-only">{t('help.assistant')}: </span>
        <p className="font-semibold">{t('help.topicQuestions', { topic: category?.label[locale] ?? message.category })}</p>
        <ul className="mt-2 flex flex-col gap-1.5">
          {entries.map((entry) => (
            <li key={entry.id}>
              <Button
                type="button"
                variant="secondary"
                className={`${chipClass} w-full bg-card`}
                data-help-question={entry.id}
                onClick={() => onAskEntry(entry)}
              >
                {entry.question[locale]}
              </Button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  if (message.kind === 'related') {
    const entries = message.entryIds
      .map((id) => helpEntryById(id))
      .filter((entry): entry is HelpFaqEntry => entry !== undefined);
    return (
      <div className={bubble} data-message-id={message.id} data-help-related tabIndex={-1}>
        <span className="sr-only">{t('help.assistant')}: </span>
        <p className="font-semibold">{t('help.related')}</p>
        <ul className="mt-2 flex flex-col gap-1.5">
          {entries.map((entry) => (
            <li key={entry.id}>
              <Button
                type="button"
                variant="secondary"
                className={`${chipClass} w-full bg-card`}
                data-help-question={entry.id}
                onClick={() => onAskEntry(entry)}
              >
                {entry.question[locale]}
              </Button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  // Fallback: nothing matched. The suggestions and topics below the thread are the way forward.
  return (
    <div className={bubble} data-message-id={message.id} data-help-fallback tabIndex={-1}>
      <span className="sr-only">{t('help.assistant')}: </span>
      <p className="font-semibold">
        {t('help.fallback.title', { query: message.query })}
      </p>
      <p className="mt-1.5">{t('help.fallback.body')}</p>
    </div>
  );
}
