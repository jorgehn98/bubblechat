import { Button } from "../../controls/Button";
import { Finding } from "../../feedback/Finding";

export type ErrorsFindingProps = {
  /** Errors recorded in the last 24 hours, counted up to a bound. Zero renders nothing. */
  count: number;
  /**
   * The whole sentence, with the count in it, preformatted and pluralised by the caller:
   * "3 errores en las últimas 24 h", or "Más de 100 errores en las últimas 24 h" past the bound.
   */
  text: string;
  /** Short label above the sentence, e.g. "Lo que falla hoy". */
  label: string;
  /** The action's text, e.g. "Ver en Actividad". */
  action: string;
  /** The events tab filtered by level `error`. */
  href: string;
};

/**
 * The admin home's finding for the last day's errors; nothing when there are none. One per screen: the caller
 * picks it over another finding. Pass it only when `count > 0`: `ClientsListTemplate` demotes its empty-state
 * button as soon as `finding` is set, so an element that renders nothing would leave the screen without a primary.
 */
export function ErrorsFinding({ count, text, label, action, href }: ErrorsFindingProps) {
  if (count <= 0) return null;
  return (
    <Finding
      tone="danger"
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
