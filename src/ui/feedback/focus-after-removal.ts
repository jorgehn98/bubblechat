import { useLayoutEffect } from "react";
import type { RefObject } from "react";

/** The heading of the nearest block still on the page, else the main region. Headings of other dialogs are not on screen. */
function focusNearby(blocks: Element[]) {
  const main = document.getElementById("main");
  const heading = blocks
    .filter((block) => block.isConnected && block !== main)
    .flatMap((block) => [...block.querySelectorAll<HTMLElement>("h1, h2, h3, h4")])
    .find((candidate) => !candidate.closest("dialog, [hidden]"));
  const target = heading ?? main;
  if (!target) return;
  if (!target.hasAttribute("tabindex")) target.tabIndex = -1;
  // A message of the result still wins over this stand-in (useResultFocus).
  target.dataset.focusRescue = "";
  target.focus();
}

/**
 * For a dialog and its trigger: when what was done in the dialog removes them, focus moves to the heading of their
 * block, unless something else has taken it by then.
 */
export function useFocusAfterRemoval(trigger: RefObject<HTMLButtonElement | null>, dialog: RefObject<HTMLDialogElement | null>) {
  // The row goes away after the dialog has closed and given focus back to the trigger, so it is its removal that is
  // watched: the cleanup still sees the trigger in place, and the microtask runs once it is gone.
  useLayoutEffect(() => {
    const button = trigger.current!;
    const sheet = dialog.current!;
    return () => {
      if (document.activeElement !== button && !sheet.contains(document.activeElement)) return;
      const blocks: Element[] = [];
      for (let block = button.parentElement; block && block !== document.body; block = block.parentElement) blocks.push(block);
      queueMicrotask(() => {
        const active = document.activeElement;
        if (!button.isConnected && (active === null || active === document.body)) focusNearby(blocks);
      });
    };
  }, [trigger, dialog]);
}
