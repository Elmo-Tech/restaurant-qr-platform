/**
 * Phase 6A-8: follows a Menu Import job while it is being read.
 *
 * One request at a time: the next one is scheduled only after the previous one has settled (an interval would stack
 * requests on a slow network). A failed read backs the next one off (3 s -> 6 s -> 12 s -> 24 s -> 30 s) and the loop
 * is bounded: after `maxFailures` failures in a row, a definite refusal (a missing or forbidden job), or `maxDurationMs`
 * of following, it stops and tells the screen so the person can recover explicitly. The time limit is a real timer, so
 * it holds even when a request never settles: at the deadline the read in flight is aborted and its late answer is
 * ignored. `stop()` ends everything at once (navigation, a settled job, a restart) -- timers cleared, read aborted,
 * any answer that is still on its way dropped.
 */
export const POLL_BASE_MS = 3_000;
export const POLL_MAX_DELAY_MS = 30_000;
export const POLL_MAX_FAILURES = 5;
// The Backend gives up on a job that has been reading for 10 minutes; following it a little longer shows that answer.
export const POLL_MAX_DURATION_MS = 12 * 60_000;

/** Delay before the next read: the base after a success, doubling with each failure in a row, capped. */
export function pollDelay(failuresInARow: number, baseMs = POLL_BASE_MS, maxMs = POLL_MAX_DELAY_MS): number {
  return Math.min(maxMs, baseMs * 2 ** Math.max(0, failuresInARow));
}

export type PollPauseReason = 'failures' | 'timeout' | 'fatal';

export interface JobPollerOptions<Job> {
  read: (signal: AbortSignal) => Promise<Job>;
  /** `true` when the job needs no more following (the caller shows the next screen). */
  isSettled: (job: Job) => boolean;
  onSettled: (job: Job) => void;
  /** Following has stopped without a settled job: the person must act (check again, or leave). */
  onPause: (reason: PollPauseReason, caught: unknown) => void;
  /** A read that will never succeed by repeating it (the job is gone, the session ended). */
  isFatal?: (caught: unknown) => boolean;
  /** Read at once instead of after the first delay (an explicit "Check again"). */
  immediate?: boolean;
  baseMs?: number;
  maxDelayMs?: number;
  maxFailures?: number;
  maxDurationMs?: number;
  /** Injected for deterministic tests. */
  timers?: {
    setTimeout: (run: () => void, ms: number) => unknown;
    clearTimeout: (handle: unknown) => void;
  };
  now?: () => number;
}

export interface JobPoller {
  stop: () => void;
}

export function startJobPoller<Job>(options: JobPollerOptions<Job>): JobPoller {
  const {
    read, isSettled, onSettled, onPause, isFatal = () => false, immediate = false,
    baseMs = POLL_BASE_MS, maxDelayMs = POLL_MAX_DELAY_MS, maxFailures = POLL_MAX_FAILURES,
    maxDurationMs = POLL_MAX_DURATION_MS,
    timers = { setTimeout: (run, ms) => setTimeout(run, ms), clearTimeout: (handle) => clearTimeout(handle as never) },
    now = () => Date.now(),
  } = options;
  const startedAt = now();
  let stopped = false;
  let failures = 0;
  let timer: unknown = null;
  let deadlineTimer: unknown = null;
  let controller: AbortController | null = null;

  const clearTimers = () => {
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
    if (deadlineTimer !== null) timers.clearTimeout(deadlineTimer);
    deadlineTimer = null;
  };

  // Ends the loop for good: no timer survives, the read in flight is aborted, and every answer that still arrives is
  // dropped (`stopped` is checked after each await).
  const halt = () => {
    stopped = true;
    clearTimers();
    controller?.abort();
  };

  const pause = (reason: PollPauseReason, caught: unknown) => {
    if (stopped) return;
    halt();
    onPause(reason, caught);
  };

  // The overall deadline is its own timer, so it holds even when a read never settles (the inter-read check in
  // `schedule` is never reached then): at the deadline the read is aborted and the person is asked to act.
  deadlineTimer = timers.setTimeout(() => { deadlineTimer = null; pause('timeout', null); }, maxDurationMs);

  const schedule = (ms: number) => {
    if (stopped) return;
    if (now() - startedAt >= maxDurationMs) {
      pause('timeout', null);
      return;
    }
    timer = timers.setTimeout(() => { timer = null; void tick(); }, ms);
  };

  async function tick() {
    if (stopped) return;
    const own = new AbortController();
    controller = own;
    try {
      const job = await read(own.signal);
      if (stopped || own.signal.aborted) return;
      if (isSettled(job)) {
        halt();
        onSettled(job);
        return;
      }
      failures = 0;
      schedule(baseMs);
    } catch (caught) {
      if (stopped || own.signal.aborted) return;
      failures += 1;
      if (isFatal(caught)) return pause('fatal', caught);
      if (failures >= maxFailures) return pause('failures', caught);
      schedule(pollDelay(failures, baseMs, maxDelayMs));
    } finally {
      if (controller === own) controller = null;
    }
  }

  if (immediate) void tick();
  else schedule(baseMs);

  return { stop: halt };
}
