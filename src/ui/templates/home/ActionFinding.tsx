import { Button } from "../../controls/Button";
import { Finding } from "../../feedback/Finding";

export type ActionFindingProps = {
  /** The whole sentence, preformatted by the caller: "El bot Faro de Ciclos Alameda lleva 4,10 USD hoy, 6 veces su media". */
  text: string;
  /** Short label above the sentence. */
  label: string;
  /** The action's text. */
  action: string;
  href: string;
};

/**
 * A warning finding with one link as its primary action: a bot whose spend today is far above its average, or bots with their own key and no cap.
 * One finding per screen: the page picks it by priority, next to `ErrorsFinding`, and renders it only when there is something to say.
 */
export function ActionFinding({ text, label, action, href }: ActionFindingProps) {
  return (
    <Finding
      tone="warn"
      label={label}
      action={
        <Button variant="primary" href={href} iconEnd="arrow">
          {action}
        </Button>
      }
    >
      {text}
    </Finding>
  );
}
