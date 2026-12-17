import type { Messages } from "../i18n/messages";
import { Icon } from "./icons";

type Props = {
  message: string;
  t: Messages;
  onOpen: () => void;
  onDismiss: () => void;
};

/** The proactive bubble: a message button next to the launcher and a sibling dismiss button. */
export function ProactiveBubble({ message, t, onOpen, onDismiss }: Props) {
  return (
    <div class="w-pro">
      <button class="w-pro-open" type="button" onClick={onOpen}>
        {message}
      </button>
      <button class="w-pro-x" type="button" aria-label={t.dismissProactive} title={t.dismissProactive} onClick={onDismiss}>
        <Icon name="x" />
      </button>
    </div>
  );
}
