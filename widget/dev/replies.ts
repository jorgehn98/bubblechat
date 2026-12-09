import type { Language } from "./appearances.ts";

// Canned assistant replies in limited Markdown, long enough to arrive in several chunks.

const ECHO_LIMIT = 200;

function echo(text: string): string {
  const flat = text.replace(/\s+/g, " ");
  return flat.length > ECHO_LIMIT ? `${flat.slice(0, ECHO_LIMIT)}…` : flat;
}

export function sampleReply(question: string, language: Language): string {
  if (language === "es") {
    return [
      `Has preguntado: "${echo(question)}"`,
      "",
      "Esta es una **respuesta de ejemplo** del *servidor simulado de desarrollo*. Llega en trozos pequeños para que veas cómo el widget los va pintando:",
      "",
      "- La negrita, la cursiva y las listas se muestran como Markdown.",
      "- Los enlaces solo pueden ser https, como [la web de ejemplo](https://example.com).",
      "- El código en línea se ve así: `pnpm build:widget`.",
      "",
      "| Referencia | Producto | Stock | Precio |",
      "|---|---|--:|--:|",
      "| `LN-DL-015-30-N` | Downlight Brasa S1 15 W 3000 K negro, IP20 | 8 | 19,77 € |",
      "| `LN-DL3-015-30-N` | Downlight Brasa S3 15 W 3000 K negro, IP44 | 25 | 25,37 € |",
      "",
      "Escribe `/xss`, `/fail`, `/429`, `/409`, `/401` o `/500` para probar los casos de error.",
    ].join("\n");
  }
  return [
    `You asked: "${echo(question)}"`,
    "",
    "This is a **sample answer** from the *development mock server*. It arrives in small chunks so you can watch the widget render them:",
    "",
    "- Bold, italics and lists render as Markdown.",
    "- Links can only be https, like [the example site](https://example.com).",
    "- Inline code looks like `pnpm build:widget`.",
    "",
    "| Reference | Product | Stock | Price |",
    "|---|---|--:|--:|",
    "| `LN-DL-015-30-N` | Brasa S1 downlight 15 W 3000 K black, IP20 | 8 | €19.77 |",
    "| `LN-DL3-015-30-N` | Brasa S3 downlight 15 W 3000 K black, IP44 | 25 | €25.37 |",
    "",
    "Type `/xss`, `/fail`, `/429`, `/409`, `/401` or `/500` to try the error cases.",
  ].join("\n");
}

/** Injection attempts mixed with legitimate formatting: none of it may run or render as HTML. */
export const xssReply = [
  "**Injection test.** Nothing below may run or render as raw HTML:",
  "",
  "- Image with handler: <img src=x onerror=alert(1)>",
  "- Script tag: <script>alert(1)</script>",
  "- JavaScript link: [click](javascript:alert(1))",
  "- Data link: [data](data:text/html,<script>alert(1)</script>)",
  "- Plain http link (not https): [http](http://example.com)",
  "- Autolink: <javascript:alert(1)>",
  "- Legitimate: *italic*, **bold**, `<b>code, not bold</b>` and [a safe link](https://example.com).",
  "",
  "| <img src=x onerror=alert(1)> | \"><svg onload=alert(1)> |",
  "|---|--:|",
  "| [js](javascript:alert(1)) | <script>alert(1)</script> |",
].join("\n");