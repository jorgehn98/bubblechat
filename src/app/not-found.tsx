import type { Metadata } from "next";

import { authChrome, getLocale } from "@/app/_chrome/chrome";
import { dictionary } from "@/platform/i18n";
import { Button } from "@/ui/controls/Button";
import { PageHeader } from "@/ui/layout/PageHeader";
import { AuthLayout } from "@/ui/templates/auth/AuthLayout";

export async function generateMetadata(): Promise<Metadata> {
  return { title: dictionary(await getLocale()).notFound.title };
}

/**
 * Every 404 of the app, also the answer to an id the scope cannot see. Styled from CSS
 * files: Next's default 404 inlines a <style> without the nonce, which the CSP blocks.
 */
export default async function NotFound() {
  const [chrome, locale] = await Promise.all([authChrome("/"), getLocale()]);
  const m = dictionary(locale);
  return (
    <AuthLayout {...chrome}>
      <PageHeader title={m.notFound.title} subtitle={m.notFound.text} />
      <Button variant="primary" href="/">
        {m.notFound.home}
      </Button>
    </AuthLayout>
  );
}