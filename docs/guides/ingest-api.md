# Ingest API

Automations such as n8n or Make can add or replace a bot's knowledge documents and update its catalogue without signing in to the panel. The credentials follow the [alerts key](alerts.md) pattern: one key per client, created by the administrator in the client page's **API** tab, shown once and sent in `Authorization: Bearer <key>`. The API is server to server: no cookies, no CORS, and it is off until a key exists. An archived client's key is refused until the client is restored.

Never put the key in a URL. A revoked key stops working at once; regenerating it invalidates the old one. Only the key's prefix and dates are shown in the panel, and the key never reaches logs.

Everything you send here is content the assistant can show to visitors and the client's users can see in the panel: do not send personal data you do not need.

## Responses and limits

Every answer has `Cache-Control: no-store` and no CORS headers. Requests are limited to 120 per minute per key; past that the answer is `429 { "error": "rate_limited" }` with `Retry-After`. The limit is per credential, not per visitor or per bot.

| Answer | Body | When |
|---|---|---|
| `202` | `{ "id": "<uuid>" }` | A document was accepted (documents endpoint) |
| `200` | `{ "inserted", "updated", "unchanged", "deleted", "ignored", "durationMs" }` | A catalogue import was applied |
| `400` | `{ "error": "invalid_body", "fields": { "<field>": "required" \| "invalid" \| "too_long" \| "unknown" } }` | The body is not valid JSON/multipart or a field is missing, of the wrong type, too long or unknown. A body that cannot be parsed is `fields: { "input": "invalid" }` |
| `401` | `{ "error": "unauthorized" }` + `WWW-Authenticate: Bearer` | Missing, malformed, unknown or revoked key, or an archived client. Always the same answer |
| `405` | `{ "error": "method_not_allowed" }` + `Allow: POST` | Any method other than `POST` |
| `408` | `{ "error": "timeout" }` | The body did not arrive within 60 seconds |
| `409` | `{ "error": "extraction_busy" \| "catalogue_busy" \| "stale_import" \| "import_expired" }` | Another upload or import holds a shared place or the bot's lock; repeat the whole request after a moment |
| `413` | `{ "error": "too_large" }` | The body is over its cap (multipart: 20 MiB + 64 KiB; JSON text: 2 MiB) or the file/text is over its type's limit |
| `422` | `{ "error": "<code>" }` | The bot does not exist or is not this client's (`bot_not_found`), or the document/file was refused (see each endpoint) |
| `429` | `{ "error": "rate_limited" }` + `Retry-After`, or `{ "error": "too_many_queued" }` | Too many requests in a minute, or the key already has 20 PDF/DOCX files queued |
| `500` | `{ "error": "internal" }` | An unexpected server failure; retry later |

The checks run in this order: method, key and client, the key's rate, declared size, upload place and reception turn, body with its 60-second deadline, body shape, the bot, then the command. Nothing of the key or body is logged.

## Documents

`POST <BUBBLECHAT_PUBLIC_URL>/api/ingest/documents` adds a document to one bot's knowledge, replacing by name if a document with the same name exists. The old version keeps answering until the new one is ready; if the new one fails, the old one stays. This is the same replacement rule as the panel.

Two content types are accepted:

### File (`multipart/form-data`)

Fields:

| Field | Required | Rule |
|---|---|---|
| `botId` | yes | uuid of a bot of the client |
| `file` | yes | `.txt`, `.md`, `.pdf` or `.docx`, up to 20 MiB in the request envelope; type-specific limits apply as in the panel (`.txt`/`.md` 2 MB, PDF 20 MB and 300 pages, DOCX 10 MB) |
| `name` | no | document name (up to 200 characters after cleaning); defaults to the file name. The type still comes from the file name |

`.txt` and `.md` files are read in the request; a PDF or DOCX is stored as **queued** and the extraction queue reads it as its turn comes (two at a time in the instance). Only the shape checks and `unsupported_type`, `docx_rejected` or `too_large` are answered in the request for PDF/DOCX; `too_many_pages`, `encrypted`, `no_text`, `too_much_text`, `extraction_failed` and `extraction_timeout` appear later in the document's state in the panel. A key may have at most 20 PDF/DOCX files waiting in the queue at once (`429 too_many_queued`); text files and pasted text do not count, and neither the panel users' files nor other keys count against that key.

### Pasted text (`application/json`)

Strict JSON object, up to 2 MiB:

```json
{
  "botId": "0b6d4a52-8c43-4d36-9a35-2f1e8f1b7c11",
  "name": "Returns policy",
  "text": "Returns are accepted within thirty days of delivery..."
}
```

`botId`, `name` and `text` are required strings; `text` is limited to 200,000 characters (`413 too_large` beyond that). No other field is accepted.

### n8n example

1. Add an **HTTP Request** node with method `POST` and URL `https://chat.example.com/api/ingest/documents`.
2. Authentication: *Generic credential type* → **Header Auth**, name `Authorization`, value `Bearer <key>`.
3. For a file, send body `Form-Data` with fields `botId` (the bot id) and `file` (the binary item, file name kept or overridden with `name`). For text, send body `JSON` with `botId`, `name` and `text`; building it with `JSON.stringify` keeps quotes in a page's text from breaking the JSON.

## Catalogue

Send a CSV to `POST <BUBBLECHAT_PUBLIC_URL>/api/ingest/catalogue` (multipart `botId`, `file` and optional `refColumn`) to add, update or complete a bot's catalogue. The import runs preview and apply in the same request, with the panel's rules and conservative options: rows and columns the CSV does not bring are kept, new references are inserted and new columns are added. A CSV can be partial: for example `ref,stock,precio` updates only those columns of the products it lists. See the [catalogue core](../cores/catalogue.md) for the reference rules and limits (20 MiB file, 60 columns, 5,000-character cells, 80 MB of stored data per catalogue).

- `refColumn` is only used while the catalogue has no rows; once it has rows it is locked to its reference column. Without it (or with an empty or blank value, which counts as absent), the first import guesses from headers such as `ref`, `referencia`, `reference`, `sku`, `code`, `codigo`, `cod` or `id`, or takes the first header. A column not in the file, or another one once the catalogue has rows, answers `400 { "error": "invalid_body", "fields": { "refColumn": "invalid" | "locked" } }`.
- The API fixes `deleteMissingRows = false` and `removeMissingColumns = false`; there are no options in the request to delete rows or drop columns.
- The response is `200 { inserted, updated, unchanged, deleted, ignored, durationMs }`. Lines that block the import (repeated reference, reference over 200 characters, more cells than the header, **or fewer cells than the header**, which in the panel is only a warning) answer `422`. A blocked body is `422 { "error": "import_blocked", "errorCount": 2, "errors": [{ "line": 14, "code": "duplicate_ref", "lines": [14, 19] }, { "line": 27, "code": "short_line" }] }`: only line numbers and codes (never references or cells), with at most the first 20 entries and `errorCount` the total, and nothing is applied; the `lines` of a `duplicate_ref` carries at most its first 20 occurrences. Other file problems answer `422 { "error": "<code>", "line": 12 }`; `too_large` is `413`; a catalogue that would grow past 80 MB answers `422 catalogue_too_large`.
- A CSV with 1.5 million rows can take minutes to apply: tune the timeout of your HTTP node and of any proxy in front of BubbleChat (nginx cuts after 60 seconds without data by default; see [the deployment guide](deploy.md#2-do-not-buffer-the-widgets-answer)), and retry the same file if the connection drops. Retrying is safe: rows that already match the file are `unchanged`, and the import is atomic (it applies everything or nothing).
- There is one prepared/applied import per bot. An import sent by the API replaces any preview or applied import the panel had for that bot ("the last preview wins"). A blocked or failed API call removes the import it created, so the bot is left without its last applied import; a successful call leaves its applied result as the latest import. Conflicts (`409 stale_import`, `catalogue_busy`, `import_expired`) are answered with their code; repeat the whole request. `stale_import` also means an edit landed while the file was being read, so the request must be sent again with the current catalogue.
- The API holds one of the two catalogue upload slots from before reading the body until the apply finishes: preview and apply are one call (a request that finds the slots busy answers `409 catalogue_busy`).

### n8n example (catalogue)

Use an **HTTP Request** node, method `POST`, URL `https://chat.example.com/api/ingest/catalogue`, the same Header Auth credential, body `Form-Data` with `botId` and `file` (your CSV binary item). If your first CSV does not use a recognisable reference header, add `refColumn` with the exact header name.
