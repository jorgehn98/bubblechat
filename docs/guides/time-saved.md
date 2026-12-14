# Time saved by a bot's tools

A bot's webhook tools and its contact webhook usually start a flow in your automation platform (n8n, Make or your own code). Each response of that flow can say how many minutes of work it saved. BubbleChat adds them up by month:

- The **client's users** see the total of the month in their home and in the summary of each bot, marked as an estimate.
- The **administrator** sees the same figure in the bot's summary and, below it, a table by tool: uses, uses that reported, and time. `get_metrics` of the [MCP endpoint](mcp.md) returns the total as `timeSavedMinutes`.

Nothing has to be configured in BubbleChat. The minutes are yours to decide, and they live in the flow: how long a person would have taken to do the same.

## The header

The flow answers BubbleChat's request with this response header:

```
X-BubbleChat-Time-Saved: 5
```

| Rule | |
| --- | --- |
| Value | A whole number of **minutes**, from `0` to `480` (one working day). No decimals, sign or unit. |
| Status | It counts on a `2xx` response only. |
| Missing, sent twice or any other value | **Not reported.** Nothing is added, and the call or the delivery is still correct. |
| `0` | Reported: the flow ran and saved nothing, for example a repeated request or a document that does not exist. |
| Name | Upper and lower case are the same. |

It is a header and not a field of the body so that the model never reads it. Changing the minutes in the flow only affects later calls.

**What counts.** Every correct call of a webhook tool adds its minutes, in the month of the call. A contact adds them once, in the month it was left: the first valid value reported stays, and from then on what the flow answers to a correction of the same contact, a retry or a resend by hand adds nothing. If the first delivery reported none, a later one sets it. Conversations and contacts of **Try**, and the test buttons of the panel, never count.

## n8n

### The flow ends in a *Respond to Webhook* node

This is the usual case for a tool: the **Webhook** node has **Respond** set to *Using 'Respond to Webhook' Node*.

1. Open the **Respond to Webhook** node.
2. Under **Options**, select **Add option** → **Response Headers**, and then **Add Response Header**.
3. **Name**: `X-BubbleChat-Time-Saved`.
4. **Value**: the minutes, for example `5`.
5. Save and publish the workflow, and [check it](#check-it).

When the minutes depend on what happened, switch the value to **Expression**:

```
{{ $json.sent ? 5 : 0 }}
```

(in the workflow's JSON it is stored with an equals sign in front, `={{ $json.sent ? 5 : 0 }}`). `sent` is an example: use a field that the node before the response really gives. If each branch of the flow has its own *Respond to Webhook* node, put a fixed value in each one instead.

> **Try an expression on a copy of the workflow first.** If it throws an error, the whole response fails, not only the header, and the bot gets an error from its tool.

If a node *before* the response fails, n8n answers without the header: that call is "not reported".

### The *Webhook* node answers by itself

With **Respond** set to *Immediately* or *When Last Node Finishes*, there is no response node. Open the **Webhook** node and add the same header under **Options** → **Add option** → **Response Headers**.

With *Immediately*, the response leaves before the work is done, so the minutes count **even if the flow fails afterwards**. If that matters, answer from a *Respond to Webhook* node at the end of the flow.

### n8n's own "Estimated time saved"

That workflow setting is a different figure. BubbleChat cannot read it, and n8n's own total also counts your test runs. Write the minutes in the response header even if the setting is filled in.

## Any other platform

Add the header to the response your endpoint already gives. In Make, it is a custom header of the *Webhook response* module. In your own code, for example:

```js
response.setHeader("X-BubbleChat-Time-Saved", String(sent ? 5 : 0));
```

A reverse proxy in front of the platform must let the header through, which is the usual default.

## Check it

1. **The test buttons.** The tool's editor (**Test**) and the contact form's (**Test delivery**) make a real call to the saved URL and say what they read: "Time saved: 5 minutes", "Time saved: not reported" or "Time saved: invalid value". A test is never added to the month.
2. **The table**, after real use: the bot's **Summary**, as the administrator. It appears once some response of the month has reported, even a `0`. A webhook tool in use that has not reported says **Not reported** in words; if *Reported* is lower than *Uses*, some branch of the flow answers without the header.

## Limits

- **It is an estimate**, the sum of what your flows say. BubbleChat does not check it, turn it into money or subtract it from the cost. A visitor can also make the bot repeat a call. Use it for information, not as a basis for billing or a contractual commitment.
- **A call that is cut short or times out adds nothing**, even if the flow finishes later. Five calls in a row add up five times: give a quick lookup few minutes.
- **The contact webhook has 10 seconds to answer** and is retried when it does not. Answer well before that, or the flow runs more than once; only the response that arrives in time counts.
- **The table groups by name.** After renaming a tool, the old name keeps its own row in that month if it had reported.
- **Deleted conversations and contacts take their minutes with them**, by hand or by the [retention](../../README.md#spend-cap-retention-and-privacy), like the rest of the figures. The oldest month of the picker may be incomplete.
- Only the flows the bot calls count. MCP tools and the built-in ones (knowledge, catalogue) report no time, and calls made before your instance had this feature cannot be recovered.