import type { Metadata } from "next";

import { authChrome, getLocale } from "@/app/_chrome/chrome";
import { sourceUrl } from "@/cores/instance";
import { dictionary, t } from "@/platform/i18n";
import { PageHeader } from "@/ui/layout/PageHeader";
import { AuthLayout } from "@/ui/templates/auth/AuthLayout";

import styles from "./source.module.css";

export async function generateMetadata(): Promise<Metadata> {
  return { title: dictionary(await getLocale()).source.title };
}

// AGPL-3.0 §13: every user of the service, signed in or not, can reach its source.
export default async function SourcePage() {
  const [chrome, locale, url] = await Promise.all([authChrome("/source"), getLocale(), sourceUrl()]);
  const m = dictionary(locale);
  return (
    <AuthLayout {...chrome}>
      <PageHeader title={m.source.title} subtitle={t(locale, "source.version", { version: process.env.BUBBLECHAT_VERSION ?? "?" })} />
      <p className={styles.text}>
        {m.source.description}{" "}
        <a href={url} className={styles.url}>
          {url}
        </a>
      </p>
    </AuthLayout>
  );
}