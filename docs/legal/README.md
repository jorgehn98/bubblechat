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

## Placeholders

- `[LIKE THIS]` (square brackets, usually upper case) is a value to fill in, or a choice (`[ELEGIR: A / B]`) to make, or a block to delete.
- `[VERIFICAR]` and `[REVISAR]` mark points that need a professional or a fresh check (for example the status of the EU-US Data Privacy Framework).
- Generic names stand for the parties: `[OPERADOR]`, `[NOMBRE DEL CLIENTE]`, `[FECHA]`. Do not commit real client names, domains or contact data to this public repository; keep the filled-in copies elsewhere.

## Keeping them true

The templates describe what the product does today (retention defaults, backups, security measures, the Privacy page). Features that arrive later are marked in the text. When the product changes, update the affected template and the matching decision record.
