import { dictionary, type Locale } from "@/platform/i18n";

const REASONS = { 400: "badRequest", 403: "forbidden", 404: "notFound", 411: "lengthRequired" } as const;

/** The screen each upload form lives on, as a fixed path. */
const BACK = { catalogue: "/knowledge/catalogue", knowledge: "/knowledge" } as const;

/**
 * What an upload route answers when it cannot send the browser back to its screen: the form is posted by
 * the browser itself, so an empty body would be a blank page. Everything in it comes from the dictionary
 * and this file, nothing from the request, so there is nothing to escape or reflect.
 */
export function refusalPage(status: keyof typeof REASONS, screen: keyof typeof BACK, locale: Locale): Response {
  const m = dictionary(locale).uploadRefused;
  const html = `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${m.title}</title>
</head>
<body>
<main>
<h1>${m.title}</h1>
<p>${m.reasons[REASONS[status]]}</p>
<p><a href="${BACK[screen]}">${m.back[screen]}</a></p>
</main>
</body>
</html>
`;
  return new Response(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'" },
  });
}
