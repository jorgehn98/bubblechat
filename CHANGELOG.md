# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [1.2.0] - 2026-12-23

### Added

- Widget API: `POST /turn` accepts an optional `sendId` and `attempt`, with the new `409` codes `in_progress`, `retry_required` and `superseded`, and `GET /history` returns `sendId` and `attempt`. A client that does not send them works as before. See [the widget API](docs/widget-api.md).

### Changed

- Widget: after a dropped connection the chat finds out by itself what became of the message. It shows the stored answer, keeps waiting while the reply is still being written, delivers the message if it had not arrived, or offers Retry. It no longer says that a message was not sent, which it could not know.
- Widget: Retry brings another answer without repeating the question, also after reloading the page on an incomplete answer. The incomplete answer stays on screen until the new one starts, and the transcript keeps the question once with its last answer.
- A request that arrives twice (the browser sends it again after a cut) starts one answer: it does not call the model or the tools again, nor count as another turn of the visitor.

### Fixed

- Widget: a visitor who sent a single message no longer sees «too many messages» because the browser repeated the request or another tab was waiting for its answer.
- Widget: when a conversation expires while a message is being sent, only that message and its answer stay on screen, and the expired session is not used again. If a new conversation cannot be opened because of the network or a limit, the message is kept and can be retried.
- Widget: a conversation remembered on the device goes back to its 24 hours when the site turns the option off, and a failed attempt to remember it is undone completely.
- Widget: in English and German, the notice after a failed reply says that it could not be received, not that it could not be produced.

### Upgrading

- Migration 0059 adds two empty columns and an index to the messages table. It blocks the conversations while the index is built: about a quarter of a second with one million messages in a local test.
- Going back to 1.1.2 is safe; see [Rolling back](docs/guides/deploy.md#rolling-back).

## [1.1.2] - 2026-12-23

### Changed

- Panel: dates with a time say that they are in UTC, and the date filters of Conversations and Contacts say that days count in UTC.
- Panel: saving a catalogue row that changed after you opened it (an import, the ingest API or another person) is refused with a notice that keeps what you typed, instead of restoring the old values.
- Panel: saving Railway as a client's infrastructure source with nothing ticked is refused, instead of dropping the manual amount or the links.
- Webhook tools: every call carries its own `Idempotency-Key`, so two calls in the same turn are never taken for one.
- The legal templates cover answer ratings and the ingest key, and the backup guides rotate dumps with `-mtime +24`.

### Fixed

- Privacy: a person is found by any email or phone of the contact form, by an email written with no space around it in Chinese, Japanese or Korean, and by the id of a conversation that no longer exists. A document that fails and its stored file are settled together, so an interruption leaves no original behind. The contacts CSV also neutralises formulas inside a value; some texts, such as lists with dashes, may show an extra apostrophe.
- Sign-in: the return address after signing in is checked more strictly, and saving, exporting or sending something in the panel renews the session, so it no longer ends after seven days for someone who keeps working.
- Spend and billing: the spend cap no longer takes «1,000» or «1.000» as 1 USD. Saving one form of a client's Spend tab or of Settings · Railway no longer clears the others. The forecast of an archived client adds no more AI spend. A client's Railway links can change while it keeps one that Railway no longer lists. A reconciled OpenRouter cost is kept when a later reading comes back empty. The daily exchange-rate download retries before it reports a failure.
- Contacts: a delivery interrupted by a restart is recovered by an hourly check once it is three hours old, or marked Failed so it can be sent again. A contact's page links to its conversation only while it exists, client users see the same columns as the admin, and the field key `constructor` is no longer accepted.
- Tools: a lost DNS packet is asked for again. A call whose server answers without a response to it, or with a protocol switch, ends with an error instead of leaving the visitor waiting. A secret header left empty after a refused save is asked for again instead of keeping the old value. MCP calls and knowledge searches no longer hold memory after they finish.
- Alerts API: an alert whose `at` falls outside the years 1970 to 2999 is stored without that time instead of answering `500`.
- Answers: an answer already written is not marked as failed when the model also asks for a tool at the step limit or the spend cap, and a blank answer is not stored and offers a retry.
- Widget: reopening the chat checks again whether the bot is active; its notice follows the language the visitor picked; a question left without an answer after a reload offers a retry; after an answer is cut, the stored one is found even if the visitor's clock is wrong, and an earlier answer already on screen is not shown as the reply to a repeated message; and a half-written message is kept when the chat is closed. Page styles no longer hide the launcher by accident (`bubblechat-widget { display: none }` still does on purpose), full-height pages get no extra scrollbar, typing does not trigger the page's single-key shortcuts, and the welcome and privacy texts keep their line breaks.
- Knowledge: a Word document shows a warning when equations, certain fields or text with a forced direction could not be read, and when it has hidden text, which is used in answers like the rest. Words around a page or column break are no longer joined, and words with soft hyphens are found. The bot picker always shows the bot whose documents are on screen.
- Catalogue: the columns dialog keeps the role of a column hidden from the assistant; looking up several references returns the ones that exist even if the suggestions for the others fail; and the assistant is told that another page follows when the best matches fill the first one.
- Panel: filters are cleared when a link takes them off, transcripts show again which references the assistant looked up, a refused save keeps what was typed in more places, a domain typed without pressing Add is saved with the rest, the appearance editor confirms in the save bar and says when only part was saved, pressing Enter twice no longer sends a form twice, and archiving a client says that its bots stop answering.
- Upgrades: a migration that Postgres cancels because of a deadlock with the version still serving is tried again.
- Guides: the install commands name no fixed version, the restore test runs in a copy that cannot reach production, and the nginx example no longer cuts long silent answers or large imports.

### Upgrading

- Migration 0058 only widens the list of warnings a document may have. Going back to 1.1.1 is safe; see [Rolling back](docs/guides/deploy.md#rolling-back).
- If you copied the backup script or the nginx example of the guides, update your copy.
- Upload again the Word documents whose warnings or joined words you want to check: the original files are not kept.
- A contact form that uses the field key `constructor` must rename it.

## [1.1.1] - 2026-12-23

### Fixed

- Sign-in: the sign-in and sign-out API routes accept request bodies of up to 16 KiB and answer `413` to anything larger. A temporary password issued by the admin or by `reset-admin` while that user is changing their own password is always kept, and the change in progress is refused.
- Spend cap: it takes into account the answers in progress, so when many visitors write at once only as many answers start as the cap is expected to have room for, and starting an answer checks the latest recorded spend instead of a decision up to 30 seconds old. Bots without a cap have no new limit. Pressing Enter twice while saving the cap no longer removes it.
- Contacts: when a visitor corrects one detail, the others they had already given are kept, in the panel and in the `lead.updated` webhook, and they can correct just their phone without repeating their email. An optional detail is removed only when the assistant sends it blank, which it is told to do only if the visitor asks for it.
- Privacy: searching for a person by phone finds the number whatever spaces, dashes or other signs it was written with. The report of an erasure lists every contact the app tried to send to a webhook without getting a confirmation, and says that none was sent only when there was no delivery and no attempt. It also states how long the visitor's browser may keep the token of a remembered conversation.
- Catalogue: prices written with four or more decimals («34.000000», «12.9900»), as many shop exports do, and amounts without a leading zero («.50») are read correctly in filters, sorting and ranges. Columns whose header has quotes or line breaks can be edited, removed and chosen as the reference, and their rows saved. Saving a row or the columns keeps line breaks. The assistant's search finds the same for «42 azul» as for «azul 42».
- Knowledge: text that is only in a heading is searchable, a DOCX with a table inside another keeps the cells after the inner one, and a document with tens of thousands of tiny sections is processed with bounded memory. Other documents are split as before.
- Appearances: a save is refused with a notice, instead of replacing someone else's changes, when the appearance was saved after you opened it; the notice comes into view and what you typed stays on screen. Creating an appearance keeps the «Remember the conversation between visits» option.
- Tools: a call whose arguments arrive malformed is refused, so the model can correct it, instead of run with empty ones; when the provider cuts an answer in the middle of a step, none of that step's tools run. MCP tools without parameters work with models that require `properties` in every schema, such as OpenAI's. Refreshing an MCP server stays fast whatever its texts contain.
- Answers: numbered lists keep the number the assistant wrote when bullets, a paragraph or code come between the steps, and a line that starts with a date («31. December») shows the right day. Code between three backticks on one line is shown, and the rest of the answer keeps its formatting.
- Upgrades: a migration no longer stops the version still serving for as long as another session keeps a table locked. It waits in attempts of a few seconds and, after about 90 seconds, the new version exits with a message that explains it and nothing half applied.

### Upgrading

- Migration 0057 adds a column to the catalogues. On the first start a background job reads the stored prices again and corrects them, with no need to import the file again. Until it ends, the price filters of those catalogues may miss some rows. Going back to 1.1.0 is safe; see [Rolling back](docs/guides/deploy.md#rolling-back).
- Let every `pg_dump` finish, scheduled ones included, before you deploy this version or any later one.
- Upload again the documents with text only in headings, or with a table inside another, to pick up what was missing.
- Near a bot's spend cap, the limit notice can appear a little before the cap is spent.
- The legal templates published since 1.0.0 (data processing agreement, clause 6.5, and the subprocessors annex) gave a wrong limit for what conversation analytics sends to its model. It receives the most recent messages that fit in 100,000 characters, with no limit on the number of messages, not the last 30 messages and 12,000 characters. If you use analytics and have signed or handed over those texts, correct them and tell your client.

## [1.1.0] - 2026-12-17

### Added

- Answer feedback (#70, #68, #67). Each bot has an «Answer feedback» setting in its Settings tab, off by default and for the admin only. When it is on, the widget shows 👍 and 👎 under each stored answer, in the bot's six languages; the visitor can change or remove the rating, and it survives a reload in the same session. The widget gets an opaque reference per answer in the `X-BubbleChat-Message-Ref` header of `turn` and in `history`, and rates it with `POST /api/widget/feedback`. Ratings count in the month's metrics (an «Answer feedback» card in the bot's summary and `feedback` in `get_metrics` of the admin MCP), reach the conversation analysis as context, appear in the transcript and in a person's data export, and go with the conversation when it is deleted.
- A JavaScript API for the page (#57, #64). `<bubblechat-widget>` has `open()`, `close()`, `toggle()`, `send(text)` and `isOpen()` once it is ready, and emits `bubblechat:ready`, `bubblechat:opened`, `bubblechat:closed`, `bubblechat:conversation-started` and `bubblechat:contact-saved`, whose `detail` is only `{ appearanceId, language }`. Opening and sending need a click or a key press of the visitor, so a page cannot open the chat on its own. The widget loads nothing of third parties: [docs/widget-api.md](docs/widget-api.md) has examples to forward the events to GA4, Meta or Tag Manager. The server tells the widget that a contact was created in an epilogue at the end of `turn`, only when the widget asks for it. The embedded mode is postponed (#55).
- Agent configuration versions (#60, #71). Every real save of a bot's Agent tab, and its creation, stores a complete version of the 15 agent settings. The admin sees the list from the Agent tab, compares a version with the current configuration (with a line diff of the prompt) and restores it, which adds a new version and never deletes history. Existing bots get an initial version from the migration.
- Ingest API (#69, #72, #73). Each client can have an ingest key, created, regenerated and revoked by the admin in the client page's «API» tab and shown once. An automation such as n8n sends `POST /api/ingest/documents` to add or replace a knowledge document (a file or text, with the same replacement by name and queue as the panel) and `POST /api/ingest/catalogue` to update the catalogue from a CSV that may carry only some columns, without deleting the rows or columns it leaves out. A line with fewer cells than the header blocks the import instead of emptying stored values. The key only reaches its own client's bots, is checked again before writing, and has its own rate limit. See [docs/guides/ingest-api.md](docs/guides/ingest-api.md).
- Proactive bubble (#62). Each appearance can show a short message next to the launcher after a delay or after the visitor has been idle, off by default, with its text per language. It writes nothing in the browser before the chat is opened, and does not come back on that page once it was opened or dismissed.
- Model metrics (#59, #61). Every model call now records its duration and, for streamed chat, the time to the first text. The bot's summary has an admin-only card with, per model and in total for the month, the calls, the error rate, the mean and maximum latency, the time to first text, the tokens per second and the cost per call. The latency of a chat step ends when the model answers, not after the tools it calls.
- Conversation persistence (#56, #63). An appearance can let the visitor keep the conversation across tabs and visits, off by default. A session always starts with 24 hours; only when the visitor ticks «Remember this conversation on this device» does the widget ask `POST /api/widget/persistence` for a fixed lifetime of 30 days from the conversation's start, and only after the server confirms it does it keep the token in `localStorage`. Unticking shortens it back and removes it. Each tab keeps its own conversation.

### Fixed

- The knowledge extraction test no longer exhausts a child's memory on every run, which left a crash report each time on hosts with systemd-coredump (#54, #58).
- Integration tests have 15 s instead of 5 s, because an import preview may wait for Postgres's autovacuum of the staging table (#65).
- The lockfile no longer carries esbuild 0.18, flagged by GHSA-67mh-4wv8-2f99; nothing in BubbleChat ran its development server (#66).

### Upgrading

- Migrations 0049 to 0056 only add tables, columns, indexes and checks: the proactive bubble and persistence options of appearances, `bot_agent_versions` (with an initial version of every existing bot), the call timings of `mdl_calls`, the ingest keys (`ing_endpoints`) and the key that created a document, the feedback setting of bots, and the reference and rating of each message. Every new option starts off. Migration 0055 builds a unique index on `cnv_messages` without `CONCURRENTLY`, so writes of messages wait for it on start: about as long as a scan of that table.
- Going back to 1.0.19 is safe: it ignores the new tables and columns. Documents created through the ingest API show no author there, and versions, ratings and timings saved meanwhile stay in the database unused. See [Rolling back](docs/guides/deploy.md#rolling-back).
- A site with its own Content Security Policy needs nothing new: the widget only talks to the instance's own origin.
- The legal templates in `docs/legal/` describe the new data and recipients (ratings, the page events forwarded to the site's analytics, the persistent identifier in the visitor's browser and the ingest keys): update your copies if you use these features.
## [1.0.19] - 2026-12-14

### Added

- The time saved by the bot's tools (#16, #52). A flow says how many minutes of work it saved in its response, with the header `X-BubbleChat-Time-Saved`, and the month's total shows in the client's home and in the bot's summary, marked as an estimate. The admin also sees it by tool, next to the month's cost. It works for webhook tools and for the contact webhook; what is done in «Try» never counts. How to set it up: [docs/guides/time-saved.md](docs/guides/time-saved.md).
- The test of a tool and of the contact webhook say what the response reported: the minutes, nothing, or an invalid value.
- `get_metrics` of the admin MCP returns `timeSavedMinutes`, and the export of a person's data includes the minutes of each call and contact.

### Upgrading

- Migrations 0047 and 0048 add a column each, empty for what already exists: time counts from the first response with the header after the upgrade. Going back to 1.0.18 is safe; see [Rolling back](docs/guides/deploy.md#rolling-back).

## [1.0.18] - 2026-12-14

### Added

- Activity shows when the server repaired URLs in an answer (`agent.url_repaired`, #48), with how many had a wrong host or a wrong parameter name, linked to the conversation. It holds no URL.

### Fixed

- A panel form that gets no answer when it is saved keeps what was typed and says what is known of the change (#46, #49): the network failed, the server was restarting, or the panel was upgraded while the page was open. It used to give way to the error screen and lose the text. The sign-in is as it was.

### Upgrading

- No migration. Going back to 1.0.17 is safe; see [Rolling back](docs/guides/deploy.md#rolling-back). Panel pages left open from before this upgrade still have the old behaviour: reload them before saving.

## [1.0.17] - 2026-12-14

### Fixed

- A URL the model miscopies from a tool is repaired as the answer streams (#44, #45): the host of the brand instead of the one the tool returned, or a parameter name translated into the language of the answer. It is replaced only when exactly one URL of the turn's tool results, the bot's prompt or the conversation names the same item and differs in just that; in doubt it is left as written. The stored answer is the repaired one.

### Changed

- The assistant is told more firmly to translate the item's name in the description of a picture, instead of copying it from a catalogue in another language (#44, #45).

### Upgrading

- No migration and no setting. Going back to 1.0.16 is safe; see [Rolling back](docs/guides/deploy.md#rolling-back). A prompt that asks to change only the domain of a tool's URL (`.fr` for French visitors) should give the whole address, or the tool's domain may win.

## [1.0.16] - 2026-12-14

### Fixed

- A URL the assistant writes without link syntax (`https://…`) is a link in the widget and in the transcript; it was plain text (#41, #42). It reads as its whole host and the first 24 characters of the rest, so a long one no longer fills the bubble.
- The conversation list no longer shows the raw markup of an image or a link when the excerpt of the answer was cut inside it (#41, #42).

### Changed

- The assistant is told to copy the URLs a tool returns exactly, host included, and to translate the description of a picture when the catalogue is in another language than the conversation (#41, #42).
- Pictures in the widget sit on a light background in both themes, so a square one has no dark bands in the dark theme. The help of «Picture hosts» warns that the bot's prompt can contradict it.

### Upgrading

- No migration. Going back to 1.0.15 is safe; see [Rolling back](docs/guides/deploy.md#rolling-back). The prompt of every bot with tools changes, so its cached prefix is built again once.

## [1.0.15] - 2026-12-14

### Added

- Pictures in the answers (#13, #39). Each bot has an optional list of picture hosts in its Agent tab, empty by default and for the admin only. The widget loads an image the assistant writes (`![description](https://…)`) only from exactly those hosts, straight from the visitor's browser, and shows any other image as a link; the assistant is told how to show one only when the bot has hosts. The panel's transcripts always show links. The picture's server sees the visitor's IP address: say so in the site's privacy policy, and list only servers whose content the client controls. See the Agent tab table in the [README](README.md#bots).

### Changed

- The «Try» page of an appearance, and only that page, allows `https:` images in its Content Security Policy, so the real widget shows the pictures there too.

### Upgrading

- Migration `0046_bots_image_hosts` adds `bot_bots.image_hosts`, empty for every bot: nothing changes until the admin lists a host. A site with its own Content Security Policy must allow those hosts in `img-src`. Going back to 1.0.14 is safe; see [Rolling back](docs/guides/deploy.md#rolling-back).
- The legal templates in `docs/legal/` describe the new recipients (privacy texts, subprocessors, record of processing): update your copies if you use pictures.

## [1.0.14] - 2026-12-13

### Fixed

- A tool call cut off by the end of the turn (the visitor closed or reloaded the page, the bot's turn timeout, a server stop) is recorded as `cancelled`, not `tool_failed` (#14, #37): the external system may have completed it, for example an email may have been sent. The transcript shows it with an «Interrupted» pill and a line saying it may have been completed, and the privacy export and erasure still count it as a call that may have reached its receiver. A call the turn ended before it started is still `tool_failed`, and the bot's tool timeout is still `timeout`.

### Upgrading

- No migration. Going back to 1.0.13 is safe; see [Rolling back](docs/guides/deploy.md#rolling-back).

## [1.0.13] - 2026-12-13

### Fixed

- `POST /api/alerts` answers `required` for a `level`, `source` or `title` that is missing, as it already did for an empty `source` or `title`; it answered `invalid` (#34). A field of another type, `null` included, is still `invalid`. The [alerts guide](docs/guides/alerts.md) now states the rule.

### Upgrading

- No migration. A sender that checked for `invalid` on a missing field gets `required` instead. Going back to 1.0.12 is safe; see [Rolling back](docs/guides/deploy.md#rolling-back).
## [1.0.12] - 2026-12-13

### Added

- Alerts from the operator's automations (#15). Each client can have a key, created in the client page's «Alertas» tab and shown once; an automation such as an n8n error workflow sends `POST /api/alerts` with `Authorization: Bearer <key>`. Each alert shows in Activity next to BubbleChat's own errors, with its title and a detail page where the admin can delete it, and error alerts count in «What fails today». Equal alerts in the same hour are one row with a count, each key may send 120 requests a minute, and alerts are kept 90 days by the daily purge. Only the admin sees them. See [docs/guides/alerts.md](docs/guides/alerts.md).

### Upgrading

- Migration `0045_alerts_base` creates `alr_endpoints` and `alr_alerts`. Going back to 1.0.11 is safe, but 1.0.11 neither shows nor purges the alerts received meanwhile; see [Rolling back](docs/guides/deploy.md#rolling-back).
- The legal templates in `docs/legal/` describe the new data (records of processing, processor contract clause 6.6, rights procedure): update your copies if you use them.
## [1.0.11] - 2026-12-12

### Added

- Webhook tools can tell a call from the panel's «Try» view: the context field value `test` is `true` on the calls of a «Try» conversation and on the editor's test call, and `false` on a visitor's, and those test calls carry the header `X-BubbleChat-Test: 1` (#11). Neither authenticates anything: a flow should trust them only together with a secret header.

### Changed

- `X-BubbleChat-Test` is a reserved header name for tools and the contact webhook, and a stored one is no longer sent.

### Upgrading

- No migration. A tool or contact webhook that stored a header named `X-BubbleChat-Test` stops sending it, and saving it again fails until it is removed. Going back to 1.0.10 is safe; see [Rolling back](docs/guides/deploy.md#rolling-back).
## [1.0.10] - 2026-12-12

### Removed

- The unused `app_appearances.languages` column: an appearance's languages are its bot's since 1.0.8 (#17).

### Upgrading

- Migration `0044_appearances_drop_languages` drops `app_appearances.languages`. Upgrade from 1.0.9, never straight from 1.0.8: 1.0.8 still names the column. Going back to 1.0.9 is safe; see [Rolling back](docs/guides/deploy.md#rolling-back).
## [1.0.9] - 2026-12-12

### Added

- The launcher's accessible label and the message box's placeholder are editable per language in each tab of the appearance editor (up to 80 characters each). Left empty, the widget uses the language's default, which is never copied to the appearance, so a future change of the default reaches it (#21).

### Fixed

- The end-of-month forecast of a client with Railway infrastructure now averages the linked project's usage of the last 14 days, including the days before the client was created, instead of equalling the month so far. The AI part still averages only the days since the client was created (#18).
- A client with no history at all (created today with a manual amount or no infrastructure source) shows "Not enough history yet" instead of a forecast equal to the month so far; the client sees the same reason. In the instance's forecast total such a client counts with its month so far.

### Upgrading

- No migration. `app_appearances.languages` is no longer declared by the app but stays in the database with its default, because 1.0.8 names it in its queries; it is dropped in the next release (#17). Going back to 1.0.8 is safe; see [Rolling back](docs/guides/deploy.md#rolling-back).
## [1.0.8] - 2026-12-12

### Added

- Visitor languages per bot: in the bot's Settings tab (admin only), the **Widget languages** card picks which of Spanish, English, French, Portuguese, German and Italian the bot offers, and its default. They apply to every appearance of the bot and to its contact form. Existing bots keep Spanish and English, with Spanish as the default.
- The widget chooses the page's language (`<html lang>`) when the bot offers it, else the first of the browser's languages it offers, else the bot's default. `/api/widget/config` takes `lang` as a comma-separated list of up to 8 candidates; a single value works as before.
- A language button (a globe) in the widget's header when the bot offers two or more languages: a keyboard-operable menu with each language named in itself. The choice changes the interface and the following turns, and is kept for the conversation, stored with its token after the chat is opened.
- Default texts of appearances (AI notice, first privacy layer, status messages, contact notice), the widget's own texts, the email field's label and the agent's privacy link exist in the six languages. The French, Portuguese, German and Italian privacy texts are neutral defaults: review them before enabling a language for a client.
- The appearance editor shows a tab per language the bot offers, default first; the contact form editor asks for the labels of each offered language besides Spanish and English.

### Changed

- The widget no longer chooses a language on its own after `/config`: it uses the one the server picked, so its texts and the turns always agree.
- The language of a contact form label shown to a visitor falls back to the bot's default language, then English, when a field has none in the visitor's language.

### Upgrading

- Migration `0043_bots_languages` adds `languages` and `default_language` to `bot_bots`, with `{es,en}` and `es` for every existing bot and a check that the default is one of them. `app_appearances.languages` is no longer read and stays, with its default, so 1.0.7 still runs on this schema; it is dropped in a later release (#17). Going back to 1.0.7 is safe for the data; see [Rolling back](docs/guides/deploy.md#rolling-back).
- `/config`, `/session` and each turn read the bot's languages once more, by primary key.
## [1.0.7] - 2026-12-12

### Fixed

- The agent's catalogue search ran out of its 3 seconds, and the tool failed, whenever no word of the query was in the catalogue («¿vendéis aspiradoras?»), so the bot could not say «no» and retried for 13 to 14 seconds. With no word in any row, the whole query was compared with the whole text of every row, and each word with the start of every row. Now a word no row contains is compared with the words of the catalogue (a new table, `cat_words`, kept up to date by every write of a catalogue) and only the rows that hold a close one are read; the whole query is compared only when some of its words are in the catalogue, and with the start of each row through an index. On the measured catalogue of 10,000 rows × 60 columns, such a query answers with `missingWords` in about 20 ms. The panel's «did you mean» compares with the start of each row too.
- A failed catalogue search or lookup of the agent (its time limit included) is recorded in Activity as «Catalogue search failed», with its error code, and logged; before, only the conversation's log had it.
- «What categories do you have?»: a search with no words gave the 10 commonest categories only. A listing now gives every category (up to 200), and `facetsTruncated` with a note to the model says when a search's facets leave categories out.
- Rows that matched alike came by reference, so the first pages of «velas» were all of one brand and the model took them for the whole. Ties now go by an order that says nothing (and a listing too), and a page whose total is a lower bound carries a note telling the model to say «at least» and not to describe the other matches from it.
- A bare number («4321») sent to `get_catalogue_item` made the model say that `CS-4321` «is not the product you are looking for». The lookup now suggests first the references that contain the one asked for, and tells them apart (`containingIt`) from the merely similar ones; the tool descriptions send part of a reference to `search_catalogue`.
- The description of `search_catalogue` could pass the 2,000 characters a tool may have with 13 or more long column labels in results and a price and a category column, and then the bot failed every turn. The list of labels now gets what the rest of the description leaves, computed for each catalogue, and says how many it leaves out.
- In the Columns dialog, after «this column is chosen for two roles», the role selectors went back to the saved roles, so the conflict could no longer be seen. They now keep what was submitted, as the checkboxes did.

### Upgrading

- Migration `0042_catalogue_search_words` adds the table `cat_words` with a trigram index, a trigram index on the start of each row's searched text, and `cat_catalogues.words_version`. The index on `cat_rows` is built without `CONCURRENTLY` when the server starts, so writes to catalogues wait for it: about 1.2 s for 60,000 rows of 20 to 60 columns on the benchmark's machine, growing with the rows of every catalogue of the instance. On start, the background job that derives catalogues (`catalogue.assign-roles`) fills the words of every catalogue, one at a time; until it reaches one, a word of a query that no row contains is not forgiven as a typo there, and the search answers with `missingWords`. After going back to 1.0.6 and forward again, the same job rebuilds the words of the catalogues 1.0.6 wrote.

## [1.0.6] - 2026-12-12

### Added

- Column roles in the catalogue: which column is the product name, the price and the category, and which columns are **In results**, set in the Columns dialog (Spanish and English) and proposed from the headers at the first import. The price is read as a number from text such as «12,50 €», «1.234,56 € IVA incl.» or «12.50 EUR»; a cell with no number has no price. A role only counts on a column visible to the agent (decision 0021).
- `search_catalogue` has optional `minPrice`, `maxPrice` and `sort` (by price) when the catalogue has a price column, `category` when it has a category column, and `limit`/`offset` to page; its answer says how many match, whether more follow and, as facets, the categories and price range of the matches. A search with no words lists the catalogue.
- The CSV import preview of a catalogue's first import shows the roles proposed from the headers (name, price, category and the columns in results), and says they can be changed in the Columns dialog once applied (Spanish and English).
- `get_catalogue_item` takes several references at once and, optionally, which columns to return; without them it returns every visible column, whole.
- A measurement of the agent's catalogue search on a fictitious catalogue of 10,000 rows × 60 columns beside another bot of 50,000 rows, with 88 labelled Spanish queries (`CATALOGUE_BENCH=1`, not run in CI).

### Changed

- The agent's catalogue search returns a page of 20 compact rows (the reference and the columns in results) instead of 8 rows with every visible column: on 60-column rows, about 900 tokens per search instead of about 4,200.
- The catalogue search leaves out the filler words of a query («necesito», «para», «que»…), adds a tier between «every word» and «close to the whole query» that ranks rows by the rare words they contain and forgives a typo per word, and stops after an exact reference instead of filling the page with rows that mention it. It counts the query's words first, so the text tiers only read the rows that hold one, and a partial reference whose letters are in no row's text answers at once. On the measured catalogue, recall of the first 8 rows went from 0.72 to 0.96, the share of searches that hit the 3-second limit from 16 % to 0, the median time from 1.7 s to 0.05 s, and a partial reference takes about 25 ms. When nothing matches, it says which words occur nowhere in the catalogue.
- The list of stop words of the knowledge search moved to the platform and is shared with the catalogue; it gained a few words («quiero», «busco», «necesito», «tienes»…). The catalogue keeps «sin» and «no», which name products («sin gluten», «no frost»).

### Upgrading

- Migration `0041_catalogue_row_price_category` adds the price and category of each catalogue row (nullable), an index, and the version of each catalogue whose derived values are current. On start, a background job proposes the roles of every catalogue imported before 1.0.6 and computes its rows' prices; until it runs, the agent already gets the compact list but no price filter, and the Columns dialog already shows the proposal (saving it keeps it). After going back to 1.0.5 and forward again, the same job derives again the rows 1.0.5 wrote.

## [1.0.5] - 2026-12-11

### Fixed

- While a bot's documents were reindexed after a change of its embedding model, the agent stopped offering the knowledge search and the bot answered that it had no information about them, although 1.0.4 promised keyword answers meanwhile: a reindex sets every document to processing, and the search was offered only with a ready one. It is now offered whenever the bot has passages to search, and the Knowledge tab says «In use» meanwhile; the bot's card counts the passages the search reads, which during a reindex are the old ones (it said «0 fragmentos»). While the bot has no passage of its new model yet, the question is not embedded (nothing could match it) and any of its words find the passages, as when the embedding fails.
- The per-model spend breakdown, and the models listed for a conversation, split one embedding or reranking model into one row per name its providers return (`rerank-v4.0-fast` from Cohere and `Cohere-rerank-v4.0-fast` from Azure for `cohere/rerank-4-fast`). Those calls now count under the model requested; a chat step still counts under the model that answered, which may be a fallback. Totals are unchanged.
- Saving the default embedding model in a bot's Knowledge tab stored its name, which would have kept the bot on it after a change of the instance's default. The default is now stored as no setting, and a migration clears the name where 1.0.4 stored `qwen/qwen3-embedding-8b`, keeping any provider chosen for it; nothing is reindexed.
- The Knowledge tab and a document's page said that the assistant does not consult documents indexed with another embedding model. Since 1.0.4 they answer by keywords, not by meaning, until they are reindexed, and the notice now says so (Spanish and English).

## [1.0.4] - 2026-12-11

### Added

- An optional OpenRouter provider for every model, with the same «Prefer it / Only this provider» fields as a bot's chat provider: Settings → Analytics for the conversation analysis, and the bot's Knowledge tab for its embeddings and its reranker. Without one, nothing extra is sent (decision 0020).
- Embeddings per bot: the model and its provider can be set for each bot in its Knowledge tab, `qwen/qwen3-embedding-8b` with no provider by default. Every model must return 1536-dimension vectors, the size of the whole instance, and the panel says so. Saving runs a short test embedding with the new settings (recorded and paid like any other) and refuses a model or provider that fails or returns another size. A new model first shows how many documents and chunks the bot would embed again, a floor of the tokens and, when the test reported a price, the cost, and once confirmed reindexes that bot's documents by itself, without testing again. Saving the same settings again sends through the reindex any document still left with the old model. A change of provider alone reindexes nothing.
- An optional reranker per bot, off by default: a reranking model of OpenRouter (for example `cohere/rerank-4-fast`) orders the 30 best candidates of the knowledge search and the best 6 are used. If it fails or takes over 15 seconds, the search's own order is used and the activity log says so, and if it returns fewer results than asked, the search's own order fills the rest; with 6 candidates or fewer it is not called. Each call is recorded with the new purpose «Reranking», counts in the client's spend and the bot's cap, and shows in the per-purpose breakdown.

### Changed

- Analysis requests ask OpenRouter for `provider.require_parameters: true`, so they only go to providers that support their structured output.
- Questions to a Qwen3 embedding model carry the query instruction of its model card; documents are unchanged and need no reindex.
- A document whose vectors are of another embedding model (during a reindex, say) now answers to its words: only the meaning-based half of the search skips it.
- The release workflow tries the signed attestation a second time, a minute after a failed first attempt, in the same run. 1.0.3 has no signed attestation: its release failed at that step with a transient Sigstore error after publishing the image, and one made afterwards would describe a run that did not build it (deployment guide).
## [1.0.3] - 2026-12-11

### Added

- «Probar» (Try) on each saved appearance: the real widget inside the panel, with the appearance's saved colours, texts, notice and buttons, talking to the bot for real, for the admin and the client's users who can open that appearance. Its conversations are stored with a «Prueba»/«Test» label in Conversations, count in the client's spend and the bot's cap, and stay out of the conversation figures, the analysis and the unanswered questions; a contact left there is saved and delivered to the webhook as usual, with the same label, and stays out of the contact figures. Its webhook body carries `"test": true` at the root (a visitor's body is unchanged) and the contacts CSV export has a new last column «Prueba»/«Test» that marks it. The panel's own origin is never an allowed widget origin: it is served only with a panel session whose user may see the appearance, and a test session's token works nowhere else. It works only on the exact origin of `BUBBLECHAT_PUBLIC_URL`: on another domain of the same instance no conversation starts (decision 0019).
- An optional OpenRouter provider per bot, in the Agent tab: a provider slug that OpenRouter tries first (the default) or the only one it may use, for the main model and the fallbacks. Without one, nothing extra is sent and OpenRouter picks the provider as before. Chat only; the analytics model is unchanged.
- The widget puts the nonce of its `<script>` on the style of its shadow root, so it works on pages with a nonce-based CSP, and sends its requests with `credentials: "same-origin"` (still no cookies from any site). A page that takes the widget away can fire `bubblechat:unmount` on `<bubblechat-widget>` first, so its tree and listeners go with it, as «Probar» does when you leave it; a widget whose element was removed while it loaded mounts nothing.

### Fixed

- Settings → Railway: the warning about workspace tokens pointed to the project tokens «below», but they are above it (Spanish and English).
- Settings → Railway: after saving or removing a project token, a stale copy of the token card stayed on screen with a spinning «Comprobando…», and the saved token stayed in its field until the page was reloaded. Each form of the page now has a key of its own, so a result mounts one empty token form.
- Settings → Railway: the project tokens table names each token's environment instead of showing its id; the name is read from Railway when the token is checked, and the id is still shown if Railway does not give it.
- A client's users table no longer has a «Último acceso» / «Last access» column that was always empty: no sign-in is recorded that could fill it.
- A transcript showed a contact save that kept nothing as «No se guardó el contacto · Correcta»; it now carries a neutral «Sin guardar» / «Not saved» label.
- README: a turn has no limit of contact saves of its own (it said 2); a conversation keeps at most 10 and every attempt counts towards the visitor's tool-call limits.

## [1.0.2] - 2026-12-11

### Added

- Railway project tokens for the infrastructure cost: in Settings → Railway, one token per client project, each able to act only on its own project, as the recommended alternative to a workspace token, which can modify every project of the workspace. The hourly sync reads each project with its own token, and one failing token does not stop the others. A workspace token and project tokens cannot be used at the same time (decision 0018).

## [1.0.1] - 2026-12-11

### Added

- `OPENROUTER_WORKSPACE_ID`: every new client gets its OpenRouter key inside one existing workspace instead of a workspace of its own, so the management key can be a Custom key without access to workspaces (decision 0017).

## [1.0.0] - 2026-12-10

First release.

### Added

#### Panel and access

- Panel for a single administrator and for client users, in Spanish or English, light or dark, with a tablet and phone layout.
- Clients with their users: temporary passwords that must be changed, deactivation, and archive and restore of a client. The admin is created from `ADMIN_EMAIL` and `ADMIN_PASSWORD`.
- Sign-in limit of 10 attempts per address every 5 minutes. Client users only ever receive their own client's data.
- White label: panel name, accent colour, logo and default signature.
- Content Security Policy with a nonce on panel pages, and `/source` with the running version and the source link (AGPL).
- Keyboard, focus, announcement and contrast work in the panel and the widget following WCAG 2.2 AA (not tried with a real screen reader).

#### Bots and appearances

- Bots with system prompt, any OpenRouter model, up to 3 fallbacks, zero data retention option and pause.
- Within a turn, a bot with a spend cap answers without tools from the step after the one that reaches it, and the conversation the model reads never opens with an assistant message and is capped at 2,000,000 characters as a memory fuse that normal use never reaches.
- No limits on what the model does by default: no cap on output tokens, time, steps or tool calls of an answer, the whole conversation goes to the model (OpenRouter shortens it from the middle if it does not fit), tool results and long answers are kept whole, and the system prompt can have up to 200,000 characters. Per bot, the admin can choose a reasoning effort (sent to OpenRouter as `reasoning.effort`, `none` to switch it off) and set optional limits for output tokens, answer timeout, tools timeout, steps, tool calls how many recent messages are sent and how many calls at once each MCP server takes; the Agent tab has them, all empty by default.
- Appearances with allowed domains, colour, theme, position, rounding, logo and avatar, texts in Spanish and English, and optional "Powered by". Client users can edit the texts and the images (logo and avatar).

#### Widget

- One script tag, rendered in a Shadow DOM, under 40 KB gzip, with streamed answers and safe Markdown.
- AI notice and first privacy layer, welcome buttons, status messages, and nothing stored in the browser before the visitor opens it.
- A «New conversation» button in the header, to start over or to leave a reply that hangs. The widget never cuts a reply for being slow or quiet.
- After a cut or failed reply the widget reads the conversation back: an answer that was stored is shown (marked incomplete if it was cut, also on reload) and never offered for a paid retry.
- Server-side origin check and rate limits per address (high enough for an office or a mobile carrier sharing one) and per session. A bot has no ceiling of its own, so a site with many visitors at once works, and a full memory of limits drops the oldest window instead of turning visitors away.

#### Knowledge, catalogue and contacts

- Documents from pasted text, `.txt`, `.md`, PDF and DOCX, searched by meaning and by words (the question's embedding is waited for, with no time cut), with replacement by name, retry and an hourly sweep of stuck ingestions. No OCR.
- PDF and DOCX files are read two at a time; the rest of those sent meanwhile are accepted and wait their turn as «Queued» documents instead of being refused (up to 20 waiting per user, none for the instance as a whole), and the page says so and updates itself. A file that cannot be read now shows its reason on the document instead of in the upload dialog.
- Product catalogue per bot: CSV import with a preview of the differences, row editor, hidden columns, search by reference and typo-tolerant text (the assistant gets up to 8 rows with whole cells, up to 5,000 characters), and CSV export.
- Catalogue imports of any number of rows in bounded memory: the CSV is read as a stream and its lines are staged in the database, compared with the catalogue in pages and applied in one transaction, so 1.5 million rows take no more memory than 100,000 (about 170 MB above an idle process). The preview pages through the lines that will be inserted, updated, deleted or ignored and through the ones that block, and a failed upload keeps the previous preview.
- No limit of content per bot: documents and chunks, catalogue rows, active tools, MCP servers and allowed domains are not capped (only the size of each upload, 60 catalogue columns and the two catalogue uploads read at once stay), and the CSV exports of contacts and the catalogue download whole, streamed in batches. A model provider may refuse a request with more tools than it accepts.
- Contact form captured in the conversation after a privacy notice, delivered by webhook (envelope or flat body, retries, idempotency key, encrypted secret headers) and exportable as CSV, at most 10 contacts saved per conversation and no limit per message.
- Conversations with transcript and tool calls, for the admin and the client. The admin also sees each model call of a conversation with the provider that answered, its tokens and its cost.

#### Webhook and MCP tools

- The admin's own webhook tools and MCP servers per bot, with approval of each MCP tool and re-approval when it changes.
- Outbound calls refuse non-public addresses unless the admin lists the host.

#### Privacy

- Retention of conversations and contacts per bot with a daily purge.
- Search, JSON export and erasure of one person.
- Requests to OpenRouter ask for providers that do not collect data.
- Legal templates in [`docs/legal`](docs/legal/README.md) (Spanish, not legal advice).

#### Activity

- Operational events and a log of changes, kept for 12 months and carrying ids and codes only (plus the internal hosts added or removed).

#### Money and reconciliation

- Optional monthly spend cap per bot with an hourly ceiling.
- Prompt caching: every chat request carries the conversation as its OpenRouter session (so its requests reach the provider that holds the cache) and asks for automatic caching, and the contact tools and rules read the same before and after the privacy notice so the cached prompt is not lost mid-conversation. In a real six-turn conversation with a small Claude model the share of input tokens read from cache went from 0% to 86–98%, and with DeepSeek from 48% to 85%.
- Optional OpenRouter workspace and key per client, or a pasted key; daily reconciliation of each client's cost with OpenRouter, and warnings of unusual spend.
- Optional Railway connector for infrastructure cost, or a manual amount.
- Monthly fee, margin and OpenRouter fee in EUR or USD with European Central Bank rates, monthly close with revisions, and an estimated total and forecast for the client.

#### Analytics

- Metrics per bot and appearance.
- Optional AI analysis of conversations (off by default): summary, intent, topics, sentiment, resolution, flags and unanswered questions that can be answered into the knowledge. Up to 100 conversations are analysed per pass, two at a time.

#### Admin MCP

- Read-only MCP endpoint at `/api/mcp` (protocol versions 2026-07-28 and 2025-11-25) with revocable tokens, personal data off by default, and eight tools.

#### Command line

- `reset-admin`, `purge-now`, `reconcile-now` and `reindex-knowledge`, shipped in the image. After the embedding model changes, the Knowledge screen marks the documents embedded with the old one as needing a reindex, instead of saying they are ready.

#### Deployment

- Docker image on GHCR (linux/amd64) published by `v*` tags with provenance, never as `latest`, and a Docker Compose example with Postgres and pgvector.
- `DATABASE_POOL_MAX` sets the size of the app's Postgres pool (10 by default, 1 to 200), for a site with many visitors at once.
- Migrations on start under an advisory lock, and `/healthz` checking the database and the job worker.
- Graceful stop: on `SIGTERM` the app takes no new requests and waits for the answers in progress up to `BUBBLECHAT_SHUTDOWN_DRAIN_SECONDS` (default 120); what is still running then is cut by the app (the model call is aborted and the partial answer stored as incomplete before the connection closes), and half-sent requests never hold the stop. Compose waits 150 s and Railway is told to (`RAILWAY_DEPLOYMENT_DRAINING_SECONDS`), the drain time plus 30 s.
- Guides for [Docker Compose](docs/guides/deploy.md) and [Railway](docs/guides/railway.md).

[1.0.2]: https://github.com/jorgehn98/bubblechat/releases/tag/v1.0.2
[1.0.1]: https://github.com/jorgehn98/bubblechat/releases/tag/v1.0.1
[1.0.0]: https://github.com/jorgehn98/bubblechat/releases/tag/v1.0.0
