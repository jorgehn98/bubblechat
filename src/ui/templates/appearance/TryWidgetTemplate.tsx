import { Button } from "../../controls/Button";
import { Card } from "../../data/Card";
import { PageHeader } from "../../layout/PageHeader";
import styles from "./appearance.module.css";
import { TryWidget } from "./TryWidget";

export type TryWidgetTexts = {
  back: string;
  title: string;
  intro: string;
  notes: readonly string[];
};

export type TryWidgetTemplateProps = {
  appearanceId: string;
  /** The appearance's name. */
  title: string;
  subtitle: string;
  backHref: string;
  texts: TryWidgetTexts;
};

/**
 * The «Probar» view of an appearance: what trying it means, and the real widget in the corner of the page,
 * talking to the bot as a visitor would (decision 0019).
 */
export function TryWidgetTemplate({ appearanceId, title, subtitle, backHref, texts }: TryWidgetTemplateProps) {
  return (
    <>
      <div>
        <Button variant="ink" href={backHref} icon="chevron-left">
          {texts.back}
        </Button>
      </div>
      <PageHeader title={title} subtitle={subtitle} />
      <Card title={texts.title}>
        <p className={styles.tryIntro}>{texts.intro}</p>
        <ul className={styles.tryNotes}>
          {texts.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </Card>
      <TryWidget appearanceId={appearanceId} />
    </>
  );
}