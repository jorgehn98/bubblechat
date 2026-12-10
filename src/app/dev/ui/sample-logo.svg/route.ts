// The sample white-label logo of the gallery (a grey rounded square with an N).
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="1.5" y="1.5" width="21" height="21" rx="6" fill="none" stroke="#6b7280" stroke-width="2.5"/><path d="M8 17V7l8 10V7" fill="none" stroke="#6b7280" stroke-width="2.5" stroke-linejoin="round"/></svg>';

export function GET(): Response {
  if (process.env.NODE_ENV === "production") return new Response(null, { status: 404 });
  return new Response(SVG, { headers: { "Content-Type": "image/svg+xml", "Cache-Control": "no-store" } });
}
