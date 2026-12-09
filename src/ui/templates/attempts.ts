import { useState } from "react";

/**
 * Counts the results of a form action (each new `state` of useActionState that `counts`), and lets
 * the screen count one of its own. Used as a `key` it remounts the form after a result: React
 * resets a form once its action ends, and an uncontrolled <select> goes back to the option it
 * first rendered, not to the value the result carries (the typed one after a refusal, the saved
 * one after a save). A fresh mount renders the right default.
 */
export function useAttempts<S>(state: S, counts: (state: S) => boolean = () => true): [attempt: number, bump: () => void] {
  const [seen, setSeen] = useState(state);
  const [attempt, setAttempt] = useState(0);
  if (seen !== state) {
    setSeen(state);
    if (counts(state)) setAttempt((count) => count + 1);
  }
  return [attempt, () => setAttempt((count) => count + 1)];
}
