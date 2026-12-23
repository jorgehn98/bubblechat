import { useLayoutEffect, useState } from "preact/hooks";
import type { ProactiveConfig } from "../api/types";

export type ProactivePlan = { trigger: "after_delay" | "idle"; delaySeconds: number; message: string };

/** A usable proactive configuration: enabled, known trigger, whole 0–300 s and a non-empty message. */
export function proactivePlan(config: ProactiveConfig | undefined, message: string | undefined): ProactivePlan | undefined {
  if (config?.enabled !== true) return undefined;
  if (config.trigger !== "after_delay" && config.trigger !== "idle") return undefined;
  if (!Number.isInteger(config.delaySeconds) || config.delaySeconds < 0 || config.delaySeconds > 300) return undefined;
  const text = typeof message === "string" ? message.trim() : "";
  if (!text) return undefined;
  return { trigger: config.trigger, delaySeconds: config.delaySeconds, message: text };
}

type Options = {
  config: ProactiveConfig | undefined;
  message: string | undefined;
  /** The bot status from the initial /config response; not polled. */
  statusActive: boolean;
  /** The tab already holds a valid conversation, so the visitor opened the chat before. */
  hasSession: boolean;
  /** The visitor opened the chat or dismissed the bubble in this mounted widget. */
  consumed: boolean;
};

const ACTIVITY_EVENTS = ["pointerdown", "keydown", "scroll", "wheel", "touchstart"] as const;

/**
 * Shows the proactive bubble once after its delay or after inactivity. The timer lives only in memory:
 * it never writes to the browser and is cleared when the visitor opens the chat, dismisses the bubble or
 * the widget unmounts.
 */
export function useProactive({ config, message, statusActive, hasSession, consumed }: Options): boolean {
  const [visible, setVisible] = useState(false);
  const plan = proactivePlan(config, message);
  const trigger = plan?.trigger;
  const delaySeconds = plan?.delaySeconds;
  const text = plan?.message;

  useLayoutEffect(() => {
    if (trigger === undefined || delaySeconds === undefined || !text || !statusActive || hasSession || consumed) {
      setVisible(false);
      return undefined;
    }
    let alive = true;
    let shown = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const listeners: Array<[EventTarget, string, EventListener]> = [];
    const visibleDocument = () => document.visibilityState !== "hidden";
    const clearTimer = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };
    const teardown = () => {
      clearTimer();
      for (const [target, type, listener] of listeners) target.removeEventListener(type, listener, true);
      listeners.length = 0;
    };
    const show = () => {
      clearTimer();
      if (!alive || shown) return;
      shown = true;
      teardown();
      setVisible(true);
    };
    const schedule = () => {
      clearTimer();
      if (!alive || shown || !visibleDocument()) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (alive && !shown && visibleDocument()) show();
      }, delaySeconds * 1000);
    };
    const onActivity = (event: Event) => {
      // An element may scroll by itself (a carousel); the visitor who scrolls one is heard by the wheel, touch or key.
      if (event.type === "scroll" && event.target instanceof Element) return;
      if (trigger === "idle") schedule();
    };
    const onVisibility = () => {
      if (visibleDocument()) schedule();
      else clearTimer();
    };
    if (trigger === "idle") {
      for (const type of ACTIVITY_EVENTS) {
        for (const target of [window, document]) {
          target.addEventListener(type, onActivity, { capture: true, passive: true });
          listeners.push([target, type, onActivity]);
        }
      }
    }
    document.addEventListener("visibilitychange", onVisibility);
    schedule();
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisibility);
      teardown();
    };
  }, [trigger, delaySeconds, text, statusActive, hasSession, consumed]);

  return visible;
}
