"use client";

import { useEffect, useState } from "react";
import { fetchMenuImageBlob } from "./api/onboarding-menu-images";
import type { MenuImageRef } from "./api/onboarding";
import { imageRefKey } from "./onboarding-menu-images";

/**
 * Authenticated image previews as object URLs. The bytes come from the Platform API with the operator's session
 * cookie (an `<img src>` could not be told apart from a cross-site request), are shared between every component that
 * shows the same image, and the object URL is revoked as soon as the last component using it unmounts.
 */

interface Entry {
  refs: number;
  controller: AbortController;
  url: string | null;
  promise: Promise<string>;
}

const MAX_PARALLEL = 4;
const entries = new Map<string, Entry>();
const waiting: (() => void)[] = [];
let active = 0;

function schedule<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      active += 1;
      task().then(resolve, reject).finally(() => {
        active -= 1;
        waiting.shift()?.();
      });
    };
    if (active < MAX_PARALLEL) start();
    else waiting.push(start);
  });
}

function acquire(caseId: string, ref: MenuImageRef): { entry: Entry; release: () => void } {
  const key = `${caseId}|${imageRefKey(ref)}`;
  let entry = entries.get(key);
  if (entry) {
    entry.refs += 1;
  } else {
    const controller = new AbortController();
    const created: Entry = { refs: 1, controller, url: null, promise: Promise.resolve("") };
    created.promise = schedule(() => fetchMenuImageBlob(caseId, ref, controller.signal)).then((blob) => {
      if (controller.signal.aborted) throw new Error("released");
      created.url = URL.createObjectURL(blob);
      return created.url;
    });
    // A failed or released fetch is reported through the hook; it is dropped from the cache so the next use fetches again.
    created.promise.catch(() => {
      if (entries.get(key) === created) entries.delete(key);
    });
    entries.set(key, created);
    entry = created;
  }
  const held = entry;
  let released = false;
  return {
    entry: held,
    release: () => {
      if (released) return;
      released = true;
      held.refs -= 1;
      if (held.refs > 0) return;
      if (entries.get(key) === held) entries.delete(key);
      held.controller.abort();
      if (held.url) URL.revokeObjectURL(held.url);
    },
  };
}

export type MenuImageState = "idle" | "loading" | "ready" | "error";

/** `ref = null` or `enabled = false` loads nothing. `retry` fetches again after a failure. */
export function useMenuImage(caseId: string, ref: MenuImageRef | null, enabled = true) {
  const refKey = imageRefKey(ref);
  const request = enabled && ref ? `${caseId}|${refKey}` : null;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ request: string; attempt: number; url: string | null } | null>(null);

  useEffect(() => {
    if (!request || !ref) return;
    const held = acquire(caseId, ref);
    let current = true;
    held.entry.promise.then(
      (url) => current && setResult({ request, attempt, url }),
      () => current && setResult({ request, attempt, url: null }),
    );
    return () => {
      current = false;
      held.release();
    };
    // `ref` is covered by `request` (its stable key).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId, request, attempt]);

  const answered = result !== null && result.request === request && result.attempt === attempt ? result : null;
  const state: MenuImageState = !request ? "idle" : !answered ? "loading" : answered.url ? "ready" : "error";
  return { url: answered?.url ?? null, state, retry: () => setAttempt((n) => n + 1) };
}
