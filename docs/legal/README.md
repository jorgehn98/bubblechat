# Legal templates

**These files are templates, not legal advice.** They are a starting point, written from the research recorded in [ADR 0014](../decisions/0014-seguridad-privacidad-cumplimiento.md) (GDPR, LSSI-CE, Regulation (EU) 2024/1689, AGPL-3.0). The project has no legal adviser. A qualified professional must review and adapt them before anyone relies on them. Each file begins with a notice that says so.

## Language

The templates are in **Spanish**, because the reference deployment and its legal framework are Spanish (GDPR as applied by the AEPD, LSSI-CE). This README is in English. The privacy texts for the widget are given in Spanish and English, matching the widget's default texts (`src/cores/appearances/internal/texts.ts`).

## Scope

BubbleChat is run by an **operator** (an agency or freelancer) for its **clients**. The client's website visitors talk to the bot.

- For visitor data the **client is the controller** and the **operator is the processor** (GDPR art. 28).
- The templates cover what the operator and the client each need to publish, sign or keep. They do not cover the deployment of your own instance (see the decisions in `docs/decisions`) or any use outside the intended purpose.
- If you install the project for your own site only, you are both operator and controller: use the privacy texts, the legal notice, the AI literacy guide, the purpose file and the rights and breach procedure, and skip the processing agreement.

## Who fills what

| File | Filled by | Used by |
|---|---|---|
| [`contrato-encargo-tratamiento.md`](contrato-encargo-tratamiento.md) | Operator and client | Signed by both |
| [`subencargados-y-transferencias.md`](subencargados-y-transferencias.md) | Operator | Annex to the contract; sent to the client |
| [`textos-privacidad-en-capas.md`](textos-privacidad-en-capas.md) | Client (with operator's help) | Client's website, widget appearance and privacy policy |
| [`aviso-legal.md`](aviso-legal.md) | Operator | Operator's site (art. 10 LSSI-CE); clients publish their own |
| [`alfabetizacion-ia.md`](alfabetizacion-ia.md) | Operator and client | Staff of both (AI Act art. 4) |
| [`finalidad-y-usos-prohibidos.md`](finalidad-y-usos-prohibidos.md) | Operator | Annex to the contract |
| [`registro-actividades.md`](registro-actividades.md) | Operator | Record of processing as processor (GDPR art. 30.2) |
| [`procedimiento-derechos-y-brechas.md`](procedimiento-derechos-y-brechas.md) | Operator | Admin procedure for data subject rights and personal data breaches |

## Features these templates assume

The templates describe the product as of version 1.1.0, and every feature in the table below is implemented in this version. **A client must never sign a promise the running version cannot keep:** if you run an older version, delete or rewrite the sentences that depend on a feature it lacks before signing. Features marked *unreleased* are implemented in the development branch and are not available in an installed older version.

| Feature | Since | Where the templates rely on it |
|---|---|---|
| Automatic daily retention purge of conversations and leads (defaults 12 and 24 months, per bot) | 1.0.0 | contract (retention, security measures), privacy texts, record of processing, rights procedure |
| Admin Privacy page `/privacy` to search, export and erase a person | 1.0.0 | contract (erasure deadline, end of service), privacy texts, record of processing, rights procedure |
| Optional monthly spend cap per bot | 1.0.0 | contract (security measures), record of processing |
| MCP servers as bot tools | 1.0.0 | contract (secrets, SSRF, client's own processors), subprocessors, record of processing, rights procedure |
| Per-client OpenRouter workspace and key (optional mode) | 1.0.0 | contract (clause 6.1), subprocessors, breach procedure |
| Informative analytics of conversations (summary, intent, topics, sentiment, resolution, unanswered questions, flag), off until the admin sets a model | 1.0.0 | contract (description of processing, subprocessors, end of service), privacy texts, purpose and prohibited uses, subprocessors, record of processing, rights procedure |
| Estimated usage total on the client user's home page | 1.0.0 | contract (clause 6.4), legal notice |
| Pictures in the answers, loaded by the visitor's browser from the hosts listed per bot (off until the admin lists one) | 1.0.15 | privacy texts (second layer, browser storage), subprocessors, record of processing |
| Admin MCP access (optional; personal data off by default per token) | 1.0.0 | subprocessors, record of processing |
| Opt-in conversation persistence in the widget between tabs and visits (per appearance, off by default; the visitor's opt-in extends the session to 30 days and keeps only the session token in `localStorage`; unticking shortens it back to 24 hours) | 1.1.0 | privacy texts (section 5.2), rights procedure |
| Answer feedback: the visitor rates an answer as helpful or not (per bot, off by default; turning it off keeps the ratings already stored, and the analytics still sends them) | 1.1.0 | contract (description of processing, clause 6.5), privacy texts, subprocessors, record of processing |
| Client ingest key, for the client's automations to update documents and catalogue (optional) | 1.1.0 | contract (security measures) |

Two limits of the analytics change what you can sign. It is **one setting for the whole instance**: there is no switch per client or per bot, so turning it on analyses the conversations of every active client, archived ones excluded (if one of them does not agree, keep it off or give that client its own instance). And turning it on also analyses the conversations whose last message is **up to 7 days old**, which started before it was on: update the privacy texts before you turn it on.

## Backups

The templates assume one model, from the deployment decisions: Railway scheduled backups daily (kept 6 days) and weekly (kept 27 days), monthly disabled. Any extra dump the operator keeps is encrypted, access-restricted and rotates within 27 days. That is why the templates say "up to 27 days". **If you choose a longer rotation, update every "27 días" in these templates.**

## Placeholders

- `[LIKE THIS]` (square brackets, usually upper case) is a value to fill in, or a choice (`[ELEGIR: A / B]`) to make, or a block to delete.
- `[VERIFICAR]`, `[REVISAR]` and `[Un profesional debe confirmar …]` mark points that need a professional or a fresh check (for example the status of the EU-US Data Privacy Framework, or whether the assistant connected to the admin MCP access is a subprocessor). They are confirmed when the templates are filled in for a real client, by the professional who reviews them, and removed from the signed copy.
- Generic names stand for the parties: `[OPERADOR]`, `[NOMBRE DEL CLIENTE]`, `[FECHA]`. Do not commit real client names, domains or contact data to this public repository; keep the filled-in copies elsewhere.

## Keeping them true

The templates describe the product as of version 1.1.0 (retention defaults, backups, security measures, the Privacy page, the analytics, the usage estimate and the admin MCP access). When the product changes, update the affected template and the matching decision record.
