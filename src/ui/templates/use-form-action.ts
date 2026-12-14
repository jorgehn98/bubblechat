"use client";

import { unstable_isUnrecognizedActionError } from "next/navigation";
import { useActionState, useCallback } from "react";

/**
 * Why an action has no answer. `connection`: the request or its answer was lost, so it may have been done or not.
 * `outdated`: the server has another version than this page, so it was not done and this page cannot do it.
 */
export type Unanswered = {
  id: number;
  reason: "connection" | "outdated";
  /** The dialog its form is in, if any. */
  dialog: HTMLDialogElement | null;
};

// Thrown with no type of their own, so known by their text: an answer that is not an action's (a proxy's error page while
// the server restarts), by Next.js; and an answer cut in the middle, by React (its error 412 in production). A test looks
// for them in the installed versions.
const LOST_ANSWER = /^(?:An unexpected response was received from the server\.|Connection closed\.|Minified React error #412;)/;

/** Null for what the action itself threw (it carries a `digest`: an error of the server, a redirect, a 404) and for a bug. */
export function unansweredReason(error: unknown): Unanswered["reason"] | null {
  if (unstable_isUnrecognizedActionError(error)) return "outdated";
  if (!(error instanceof Error) || "digest" in error) return null;
  // What fetch, and reading its body, reject with when the network fails; each browser words it its own way.
  return error instanceof TypeError || LOST_ANSWER.test(error.message) ? "connection" : null;
}

// One notice for the whole page: forms are many and only one is submitted at a time.
let current: Unanswered | null = null;
let count = 0;
const listeners = new Set<() => void>();

function show(next: Unanswered | null): void {
  if (current === next) return;
  current = next;
  for (const listener of listeners) listener();
}

export const unanswered = {
  get: (): Unanswered | null => current,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  dismiss: () => show(null),
};

// React resets a form when its action ends, which would take what was typed. The form whose action got no answer keeps
// it: its next reset is cancelled. An action is not told its form, so the one being submitted is noted on the way.
let submitting: HTMLFormElement | null = null;
const keeping = new WeakSet<EventTarget>();

if (typeof document !== "undefined") {
  document.addEventListener(
    "submit",
    ({ target }) => {
      submitting = target instanceof HTMLFormElement ? target : null;
      // React calls the action while it handles this same event.
      setTimeout(() => (submitting = null));
    },
    true,
  );
  document.addEventListener(
    "reset",
    (event) => {
      if (event.target === null || !keeping.delete(event.target)) return;
      event.preventDefault();
      // There is no reset, so nobody hears of one: some forms clear state of their own in `onReset`.
      event.stopImmediatePropagation();
    },
    true,
  );
}

/**
 * `useActionState` for the panel's forms. When the action gets no answer (the network failed, the server was restarting,
 * the panel was upgraded), the page stays as it was, with what was typed, and `UnansweredNotice` says so; with
 * `useActionState` the whole page would give way to the error screen. Any other error still goes there.
 */
export function useFormAction<State, Payload>(
  action: (previous: State, payload: Payload) => State | Promise<State>,
  initial: State,
): [state: State, dispatch: (payload: Payload) => void, pending: boolean] {
  const [state, run, pending] = useActionState<State, { form: HTMLFormElement | null; payload: Payload }>(
    async (previous, { form, payload }) => {
      if (form !== null) keeping.delete(form);
      show(null);
      try {
        return await action(previous, payload);
      } catch (error) {
        const reason = unansweredReason(error);
        if (reason === null) throw error;
        console.error(error);
        const dialog = form?.closest("dialog") ?? null;
        if (form !== null) keeping.add(form);
        // The dialogs close when their form is sent: back to it, where what was typed still is.
        if (dialog !== null && dialog.isConnected && !dialog.open) dialog.showModal();
        count += 1;
        show({ id: count, reason, dialog });
        // The same object: for the screen nothing has been answered, so it neither shows a result nor mounts its form again.
        return previous;
      }
    },
    initial as Awaited<State>,
  );
  // The form is taken here, while it is being sent: an action waits for the one before it, and runs when that is over.
  const dispatch = useCallback((payload: Payload) => run({ form: submitting, payload }), [run]);
  return [state, dispatch, pending];
}
