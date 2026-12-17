// The widget's JavaScript API for the host page (docs/widget-api.md, «JavaScript API»): methods on the
// <bubblechat-widget> host and events that bubble from it. No global and no queue: both live and die with
// the mounted widget, like `bubblechat:unmount`.

export type PageEventName = "ready" | "opened" | "closed" | "conversation-started" | "contact-saved";

/** Each returns synchronously whether it was accepted; `send` is accepted for sending, not delivered. */
export type PageControls = {
  open(): boolean;
  close(): boolean;
  toggle(): boolean;
  send(text: string): boolean;
  isOpen(): boolean;
};

const METHODS = ["open", "close", "toggle", "send", "isOpen"] as const;

/**
 * True when the page runs inside a visitor's click or key press. Opening creates the session and stores its
 * token, which may only happen because the visitor asked (decision 0014): without that, nothing is done.
 * Checked when the method is called, never after an await, when the activation may have expired. A browser
 * without `navigator.userActivation` is refused.
 */
export function visitorActivated(method: keyof PageControls): boolean {
  if (navigator.userActivation?.isActive === true) return true;
  console.warn(`BubbleChat: ${method}() only works from a click or a key press of the visitor; ignored.`);
  return false;
}

/** Links one mounted widget to its host: the methods it sets there and the events it fires on it. */
export function linkPage(host: HTMLElement, appearanceId: string) {
  let linked = true;
  let controls: PageControls | undefined;
  const methods: PageControls = {
    open: () => controls?.open() ?? false,
    close: () => controls?.close() ?? false,
    toggle: () => controls?.toggle() ?? false,
    send: (text) => controls?.send(text) ?? false,
    isOpen: () => controls?.isOpen() ?? false,
  };
  return {
    /** The widget's controls now; App gives them after every render, so the methods see its latest state. */
    control(latest: PageControls): void {
      if (linked) controls = latest;
    },
    /** `detail` names nothing of the visitor, the contact or the conversation (PRD D1). */
    emit(name: PageEventName, language: string): void {
      if (linked) host.dispatchEvent(new CustomEvent(`bubblechat:${name}`, { bubbles: true, detail: { appearanceId, language } }));
    },
    bind(): void {
      Object.assign(host, methods);
    },
    /**
     * Silences the widget and takes back the methods it set, not ones another copy or the page put there. A
     * method the page kept a reference to stops working too: it would start a session for a tree that is gone.
     */
    unlink(): void {
      linked = false;
      controls = undefined;
      for (const name of METHODS) if ((host as Partial<PageControls>)[name] === methods[name]) Reflect.deleteProperty(host, name);
    },
  };
}

export type PageLink = ReturnType<typeof linkPage>;