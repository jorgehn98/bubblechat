# Automation alerts

The tools of a bot often run in your own automation platform (n8n, Make). When one of those workflows fails outside a chat turn (a retry, a scheduled job, an email that bounces, a sheet that cannot be read), BubbleChat would not know. With an **alerts key** per client, the workflow's error handler can report the failure to BubbleChat, and the administrator sees it in **Activity** next to BubbleChat's own errors. Alerts of level `error` also count in the home page's "What is failing today".

Only the administrator sees alerts and keys; client users never do.

## The key

Each client has at most one alerts key. The administrator creates, regenerates and revokes it in the **Alerts** tab of the client's page in the panel, which also shows the endpoint's URL, the key's first characters and when the last alert arrived.

- The key (`bcalr_…`) is shown **once**. The instance only keeps its hash and its first characters, to recognise it.
- **Regenerating** it makes the old one stop working at once; **revoking** it does the same, for good. A new key can be created after revoking.
- While the client is **archived**, its key is refused; restoring the client makes it work again.
- Send it in the `Authorization: Bearer <key>` header, never in the URL, which ends up in access logs.

## The endpoint

`POST <BUBBLECHAT_PUBLIC_URL>/api/alerts`, with a JSON body of at most 16 KiB:

```json
{
  "level": "error",
  "source": "n8n · Orders",
  "title": "Node \"Read sheet\" failed",
  "detail": "The sheet could not be read: permission denied",
  "url": "https://n8n.example.com/workflow/12/executions/345",
  "at": "2026-12-13T10:15:00Z",
  "botId": "0b6d4a52-8c43-4d36-9a35-2f1e8f1b7c11"
}
```

| Field | Required | Rule |
|---|---|---|
| `level` | yes | `error`, `warning` or `info` |
| `source` | yes | 1 to 100 characters: where it comes from (platform and workflow) |
| `title` | yes | 1 to 200 characters: what failed, **without values that change on every run** |
| `detail` | no | up to 4,000 characters: a short message |
| `url` | no | `http` or `https`, up to 2,000 characters: the link to the execution |
| `at` | no | ISO 8601 with a time zone (`Z` or an offset): when it happened, for information only. A year outside 1970 to 2999 (in UTC) is ignored and the alert is kept without it |
| `botId` | no | the id of one of the client's bots, if the failure is about one |

Unknown fields are refused. Control characters other than tab and line feed, and bidirectional controls (which could show a title in another order than it has), are removed and the text is trimmed before the limits are checked. The URL is stored as the URL parser writes it (`HTTPS://Host.example` becomes `https://host.example/`), and the 2,000 characters apply to that form; a URL with a user name or password is refused. Leave out a field you do not have rather than sending an empty string or `null`.

| Answer | Body | When |
|---|---|---|
| `202` | `{ "id": "<uuid>" }` | Stored (or added to an equal alert of the same hour) |
| `400` | `{ "error": "invalid_body", "fields": { "<field>": "<code>" } }` | Invalid body; codes such as `required`, `too_long`, `invalid`, `invalid_url`. A `level`, `source` or `title` that is missing, or a `source` or `title` empty after cleaning, is `required`; a field of another type, `null` included, or a `level` that is not one of the three, is `invalid`. A body that is not JSON is `{ "input": "invalid" }` |
| `401` | `{ "error": "unauthorized" }` | Missing, malformed, unknown or revoked key, or an archived client: always the same answer |
| `413` | `{ "error": "too_large" }` | Body over 16 KiB |
| `422` | `{ "error": "bot_not_found" }` | `botId` does not exist or is another client's |
| `429` | `{ "error": "rate_limited" }` | More than 120 requests in a minute with this key; wait the seconds in `Retry-After`. Every request with a valid key counts, also one refused as an invalid body or a foreign bot; only those refused by this limit do not |

Every answer carries `Cache-Control: no-store`. There is no CORS: the endpoint is for servers, not browsers.

**Grouping.** Alerts with the same client, bot, level, source and title within one UTC hour are one alert whose count goes up, keeping the latest detail, URL and time. Only the first of each hour shows as a new row in Activity and counts in "What is failing today". That is why the title must be stable: put the workflow and node in it, and the changing parts (ids, values) in `detail`.

**In Activity.** An alert's row shows its title and source; its title opens the alert's page, with the detail, the times, the count and the execution's link (with the host it goes to beside it). Filter by the core **Alerts** to see only them.

**Retention.** Alerts are kept **90 days** from their reception and deleted by the daily purge; the administrator can delete one sooner from its page. Their row in Activity stays and says the alert was deleted.

## Connect n8n

Create an **error workflow** in n8n and set it as the error workflow of the workflows you want to watch (workflow settings → *Error workflow*).

1. **Error Trigger** node: it runs when a watched workflow fails.
2. **HTTP Request** node:
   - Method `POST`, URL `https://chat.example.com/api/alerts`.
   - Authentication: *Generic credential type* → **Header Auth**, with name `Authorization` and value `Bearer <key>`. Keeping the key in a credential keeps it out of the workflow's JSON.
   - Send body: JSON, *Using JSON*, with this expression. Building the object with `JSON.stringify` keeps quotes in an error message from breaking the JSON, cuts the text to the limits, and leaves out the URL when there is none (`undefined` fields are dropped):

```
{{ JSON.stringify({
  level: "error",
  source: ("n8n · " + $json.workflow.name).slice(0, 100),
  title: ("Node " + ($json.execution?.lastNodeExecuted || "trigger") + " failed").slice(0, 200),
  detail: ($json.execution?.error?.message ?? $json.trigger?.error?.message ?? "").slice(0, 4000),
  url: $json.execution?.url || undefined
}) }}
```

Add `botId: "<bot id>"` when the workflow belongs to one bot. n8n only gives the execution URL when the failed execution is saved: turn on *Save failed production executions* in the settings of the watched workflows. When the trigger of a watched workflow is what failed (a webhook or polling trigger that could not start), n8n sends `trigger` and `workflow` and no `execution`; that is why the expression reads `execution` with `?.`. Such an alert is titled "Node trigger failed", takes its detail from `trigger.error.message` and has no URL.

**Send only what helps you find the failure: the workflow, the node, a short message and the execution URL. Never send the input data of the execution** (the contact a form sent, the content of an email or a row). An alert may still hold personal data, such as an address that bounced: that is why alerts are kept 90 days, only the administrator sees them and they can be deleted by hand. They are not part of a person's search, export or erasure in the privacy page, because their text cannot reliably find someone.

The same request works from any platform that can send an HTTP request on failure, such as a Make error handler route.