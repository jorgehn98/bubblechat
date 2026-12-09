import type { Locale, Messages } from "@/platform/i18n";
import { Button } from "@/ui/controls/Button";
import { Finding } from "@/ui/feedback/Finding";

import { activityHref } from "./_query";
import { recentErrorsText, type RecentErrors } from "./_recent-errors";

/** The admin's home notice: the errors of the last 24 hours, with the events filtered to errors one click away. */
export function RecentErrorsFinding({ errors, locale, texts }: { errors: RecentErrors; locale: Locale; texts: Messages["activity"]["finding"] }) {
  return (
    <Finding
      tone="danger"
      label={texts.label}
      action={
        <Button variant="primary" href={activityHref({ tab: "events", level: "error" })} iconEnd="arrow">
          {texts.action}
        </Button>
      }
    >
      {recentErrorsText(locale, texts, errors)}
    </Finding>
  );
}