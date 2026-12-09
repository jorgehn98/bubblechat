import { Button } from "../../controls/Button";
import { Finding } from "../../feedback/Finding";

export type UncappedBotsFindingProps = {
  /** The whole sentence, preformatted by the caller: "2 bots con clave propia no tienen tope de gasto". */
  text: string;
  /** Short label above the sentence. */
  label: string;
  /** The action's text. */
  action: string;
  href: string;
};

/**
 * The admin's finding for bots that use their own key and have no spend cap, linking to the settings where the cap is set. Last in priority
 * after `SpendAnomalyFinding` and `ErrorsFinding`: one finding per screen, chosen by the page.
 */
export function UncappedBotsFinding({ text, label, action, href }: UncappedBotsFindingProps) {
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
