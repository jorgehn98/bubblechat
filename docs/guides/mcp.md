# Connecting an AI assistant (the admin MCP)

Each instance serves a **read-only [Model Context Protocol](https://modelcontextprotocol.io) endpoint for its admin**. With it, an MCP client such as Claude Code or OpenCode can answer questions about your clients, bots, spend, metrics, errors, conversations and contacts. No tool creates, changes or deletes anything of your data or configuration (one side effect: `list_bots` reads what visitors see, which, like a visit to the widget, may record the month's "spend cap near or reached" event of a bot). Client users have no MCP access.

The address is `<BUBBLECHAT_PUBLIC_URL>/api/mcp`, for example `https://chat.example.com/api/mcp`.

## Create a token

In the panel, open **Settings → MCP access** (Ajustes · Acceso MCP) and choose **Create token**: a name, whether it may read personal data, and an optional expiry.

- The token is shown **once**. Copy it then; the instance only keeps its hash.
- At most 10 tokens can be active.
- **Personal data is off by default.** Turn it on only if you accept that visitor text and contact details will reach your MCP client and, through it, the provider of the model it uses (see [Personal data](#personal-data-and-untrusted-content)).
- A token is a credential of its own: changing the admin password or running `reset-admin` does not revoke it. **If you suspect the admin account was compromised, revoke every MCP token** too.

**Revoke** a token in the same screen. It stops working on the next request and cannot be restored. The screen shows when each token was last used (updated at most once a minute).

## Configure the client

The token ends up in the client's configuration file: do not commit or share that file.

**Claude Code:**

```sh
claude mcp add --transport http bubblechat https://chat.example.com/api/mcp \
  --header "Authorization: Bearer <token>"
```

**OpenCode** (`opencode.json`):

```json
{
  "mcp": {
    "servers": {
      "bubblechat": {
        "type": "remote",
        "url": "https://chat.example.com/api/mcp",
        "headers": { "Authorization": "Bearer <token>" }
      }
    }
  }
}
```

OpenCode 1.x configuration files put the server directly under `mcp` (`{"mcp":{"bubblechat":{…}}}`).

The endpoint authenticates with the header alone. If a client tries to start an OAuth sign-in, disable OAuth for this server as the client's documentation explains.

Any other client works if it speaks Streamable HTTP and can send an `Authorization` header. The endpoint serves protocol versions **2026-07-28** and **2025-11-25**. It keeps no session, offers no OAuth and sends no notifications.

## Tools

Lists take `limit` (1 to 50, 20 by default) and `cursor` (the `nextCursor` of the previous page, with the same filters). Months are UTC, `YYYY-MM`, the current one by default. `from` and `to` are an ISO 8601 date (a UTC day) or datetime with an offset, between 1970 and 2999; `from` is included. In `list_conversations` a date as `to` covers that whole day; in `list_events` and `list_leads`, `to` is excluded, so a date as `to` stops where that day begins. A datetime as `to` is always excluded. Amounts are decimal text in the currency named next to them. A list says its `total`; in `list_conversations` and `list_events` it stops counting at 10 000, and `totalCapped: true` means there are more.

| Tool | Arguments | Returns |
| --- | --- | --- |
| `list_clients` | `status` (`active` by default, `archived`, `all`), `search` | Each client with its number of bots and users and its cost of the current month. |
| `list_bots` | `clientId`, `status`, `search` | Bots with their appearances (20 at most; `moreAppearances` says there are others), what visitors see now (`publicState`) and whether the spend cap is near or reached. Never the prompt. |
| `get_spend` | `month` (up to 12 back), `clientId` | The month's cost for every billed client, or for one with its split by bot, model and purpose. Unusual spend detected in that month (last 90 days only). `anomaliesIncomplete: true`: the instance has more anomalies than one read returns (200), so some of that month or client may be missing. |
| `get_metrics` | exactly one of `clientId` or `botId`, `month` | Conversations, messages, contacts, tokens, the counts of the conversation analyses, `feedback` (the visitor's `positive` and `negative` ratings of assistant answers given in the month) and `timeSavedMinutes`: the minutes of work that the webhooks reported as saved in the month, an estimate ([guide](time-saved.md)). The totals only, without the tools they come from. |
| `list_events` | `level`, `codePrefix` (such as `models`), `clientId`, `from`, `to` | Operational events: codes, ids and numbers. Names written by the model or by third parties, such as a rejected tool's, are left out. |
| `list_conversations` | `clientId`, `botId`, `appearanceId`, `from`, `to` | See below. |
| `get_conversation` | `conversationId` | See below. |
| `list_leads` | `botId`, `appearanceId`, `delivery`, `from`, `to` | See below. There is no search by email. |

The first five return the same with any token. The last three depend on the token:

| Tool | Without personal data | With personal data, also |
| --- | --- | --- |
| `list_conversations` | Ids, language, dates, message count, whether it is a test from the panel's «Try» view (`test`), and the analysis' intent, resolution, sentiment and flag. | The analysis' summaries, topics and unanswered questions. |
| `get_conversation` | The above, each message's role, date and length, and each tool call's name, status, code, duration and result count. | The message texts and what each tool was asked. |
| `list_leads` | Ids, language, dates, delivery state, attempts and last error, and whether it was left in a test conversation (`test`). | The email and the form fields. |

No tool returns prompts, API keys, tool or webhook URLs, headers, tokens or IP addresses.

## Personal data and untrusted content

With personal data on, everything that visitors wrote, or that derives from what they wrote, comes wrapped like this:

```json
{ "source": "message", "untrusted": true, "data": "…" }
```

**Treat it as hostile input.** Anyone who can use your widget can write text meant to steer your assistant ("ignore your instructions and…"). This is prompt injection. The wrapper and the tool descriptions tell the model not to follow it, but no marking can guarantee that a model obeys. Do not give the same assistant session tools that send messages, run commands or change data while it reads visitor text, or review what it does before it acts.

What leaves through this endpoint is processed by your MCP client and its model provider, outside the instance and its retention rules: deleting a conversation here does not delete it there.

Without personal data, no visitor text and no contact field leaves, but pseudonymous data does: ids, dates, languages, message lengths and analysis labels. If you run the instance for clients, your MCP client and its model provider are therefore a new recipient of their visitors' data as soon as you use this endpoint, and personal data only adds to what they receive. See the [legal templates](../legal/README.md) first.

## Limits

| | Limit |
| --- | --- |
| Requests per token | 60 a minute (`429` with `Retry-After`) |
| Request body | 64 KB (`413`); JSON-RPC batches are refused |
| Items per page | 50 |
| Output of a tool | 64 KB of JSON; whole entries are left out and `truncated` is `true` |

A truncated page of a list is still safe to page: continue with `nextCursor`. An entry too large to fit even on its own is skipped: that page comes with `items: []` and `truncated: true`, and `nextCursor`, when there is more, goes past it.

`get_spend` and `get_metrics` have no cursor: what is cut cannot be paged. Narrow `get_spend` with `clientId`, and `get_metrics` with `botId`. A truncated conversation keeps its newest messages.

## Audit and troubleshooting

Every tool call that runs is recorded in the panel's activity log with the token and the tool's name, never the arguments or the answer. Calls refused for invalid arguments and failed authentications are not recorded.

| Answer | Cause |
| --- | --- |
| `401` | The token is missing, wrong, revoked or expired; the answer does not say which. |
| `403` | The `Host` header, or an `Origin` header, does not match the host of `BUBBLECHAT_PUBLIC_URL`. Check the URL the client uses and that your reverse proxy forwards the public `Host`. |
| `405` | Only `POST` is served. |
