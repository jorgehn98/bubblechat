import { Button } from "../../controls/Button";
import { Finding } from "../../feedback/Finding";

export type SpendAnomalyFindingProps = {
  /** The whole sentence, preformatted by the caller: "El bot Faro de Lumbre Norte lleva 4,10 USD hoy, 6 veces su media". */
  text: string;
  /** Short label above the sentence. */
  label: string;
  /** The action's text. */
  action: string;
  href: string;
};

/**
 * The admin's finding for a bot whose spend today is far above its average. First in priority on the admin home and clients list:
 * anomaly, then `ErrorsFinding`, then `UncappedBotsFinding`. The page picks one and renders it only when there is something to say.
 */
export function SpendAnomalyFinding({ text, label, action, href }: SpendAnomalyFindingProps) {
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
