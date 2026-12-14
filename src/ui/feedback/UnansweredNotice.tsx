"use client";

import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { unanswered, type Unanswered } from "../templates/use-form-action";
import { Toast } from "./Toaster";
import styles from "./toast.module.css";

type UnansweredNoticeProps = {
  /** By reason: what is known of the change, and what to do. */
  texts: Record<Unanswered["reason"], string>;
  closeLabel: string;
};

/**
 * Says that the last form action got no answer (`useFormAction`), until it is closed or a form is submitted again. Inside
 * the open modal dialog, if there is one: everything outside it is inert and under its backdrop.
 */
export function UnansweredNotice({ texts, closeLabel }: UnansweredNoticeProps) {
  const notice = useSyncExternalStore(unanswered.subscribe, unanswered.get, () => null);
  const dialog = notice === null ? null : [...document.querySelectorAll("dialog[open]")].at(-1);
  const region = (
    <div className={styles.region}>
      <div role="alert" className={styles.stack}>
        {notice !== null && (
          <Toast key={notice.id} tone="danger" duration={null} closeLabel={closeLabel} onDismiss={unanswered.dismiss}>
            {texts[notice.reason]}
          </Toast>
        )}
      </div>
    </div>
  );
  return dialog ? createPortal(region, dialog) : region;
}