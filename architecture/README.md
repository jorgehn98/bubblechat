# Architecture guardians

`owners.json` is the single source of who owns what (owner map and levels of the v1 core design). The guardians in `tests/guardians/` read it and fail when the code disagrees. When a task creates a core, it adds the core here in the same change.

## owners.json

```jsonc
{
  "owners": {
    "<name>": {                        // lowercase letters and digits; also the <owner> of migration file names
      "kind": "platform | core | crosscut | composition | presentation",
      "paths": ["src/cores/<name>/**"], // globs relative to the repository root (** spans folders, * one segment)
      "tablePrefix": "abc_",           // owners with tables (platform, core, crosscut); unique per owner
      "level": 0,                      // core only: 0..6
      "publicSurface": "src/cores/<name>/index.ts", // core only
      "channels": [                    // core only: every value exported by index.ts
        "createThing",
        { "name": "refund", "consumers": ["billing"] } // optional: only these owners may import it
      ],
      "mayImport": ["styles"]          // presentation only: other presentation owners it may import
    }
  }
}
```

- Every path pattern must match a live file (a `.gitkeep` counts): add an owner or a pattern when its first file lands, not before.
- Migrations are owned by the owner in their name: `drizzle/NNNN_<owner>_<description>.sql`. They may only touch objects (tables, indexes, types, views, sequences, triggers, policies, rules, comments) with the owner's prefix; only `platform` manages extensions.
- Database objects (`pgTable`, `pgEnum`, `pgSequence`, `pgView`, `pgMaterializedView`) are declared only as a direct call with a literal name in the owner's `schema.ts`. Any other use of a `drizzle-orm/pg-core` builder, `pgTableCreator` and `pgSchema` included, fails the tables guardian. `index.ts` never exports a value declared in a `schema.ts`.
- Scripts are `.ts` or `.tsx`: the metatest rejects `.js`, `.jsx`, `.mjs`, `.cjs`, `.mts` and `.cts` under `src/`, `widget/` and `drizzle/`.

## Channels with consumers

A channel listed by name may be imported by any higher owner or by composition. A channel written as `{ "name", "consumers" }` (non-empty, unique list of owners) is for those owners only, for channels that return money or visitor text. The `imports` guardian fails any other owner that imports it, composition (`src/app/**`, `src/instrumentation.ts`) and crosscuts included; the core itself may always use it. `loadOwners` rejects a channel declared twice and a consumer that is not an owner, is the core itself, or can never import the core: a `platform` or `presentation` owner, or a core at the same or a lower level (consumers are cores above it, crosscuts and composition).

What counts as importing a channel, for an edge that lands on the core's public surface:

- Named imports and `export { a } from`, by the original name (`import { a as b }` is `a`), and a destructured `const { a } = await import("…")` or `require`. Type-only forms (`import type`, `import { type a }`, `export type { a } from`, `import("x").T`) are ignored.
- When the names cannot be told (`import * as m`, `export *`, `export * as m`, an `import()` or `require()` that is not destructured) and the surface has a restricted channel the importer may not use, the import fails too: name the channels you take. Property access on a namespace is not tracked.

**A consumer may not pass the channel on.** Any re-export of a restricted channel is a violation even from an allowed consumer, since anyone could then import it from the consumer: `export { a } from "…"`, `export { a }` or `export default a` of a name the file imported, `export * from`, `export * as m from` and `export { m }` of a `import * as m` (the last three when the surface restricts anything). Type-only re-exports (`export type { a } from`, `export type * from`) are ignored. The remaining limit: a consumer that wraps the channel in its own function or value (`export const pay = () => payout`, `export const alias = payout`) is trusted; that is what naming a consumer means, so a review of the consumer's own exports is still needed.

Keys, all ratchetable like any import rule: `<file> -> <core>.<channel> [consumer]` (one per channel taken by a non-consumer), `<file> -> <public surface> [opaque-consumer]`, `<file> -> <core>.<channel> [re-export]` (a consumer re-exporting it) and `<file> -> <public surface> [opaque-re-export]`.

## Jobs of a core

The platform cannot import cores, so a core's jobs are registered from composition: `src/instrumentation.ts` imports the core's `index.ts` and calls `registerJob` from `@/platform/jobs` for each job, before `startNodeServer()` starts the worker. The handler calls one of the core's commands and passes only ids.

## Scoped reads (guardian 5)

Every client-scoped read registers a case in `tests/guardians/scoped-reads.ts` (`scopedReads`), and the integration test runs it against the run's database:

```ts
{
  name: "conversations.listConversations",
  // Seed at least two rows per client. `markers` are unique strings written into text
  // columns the read returns, so a leak shows even when the rows carry no ids.
  async seed(db, clientA, clientB) {
    return { a: { ids, total: 2, markers }, b: { ids, total: 2, markers } };
  },
  // Call the core's read as `scope` and adapt its result.
  async read(db, scope, { cursor, limit }) {
    const page = await listConversations(scopeFor(scope), { cursor, limit });
    return { rows: page.items, total: page.total, nextCursor: page.nextCursor };
  },
}
```

The harness reads as each client one row at a time until `nextCursor` is null. It fails if any page or decoded cursor holds the other client's ids or markers, if a page reports a total other than the client's own, if the pages add up to a different row count, or if the other client accepts this client's cursor differently from an invalid one (a cursor must be bound to its scope).

A read of one record by id (such as `clients.getClient`) registers in `scopedLookups` instead, since it returns a single row:

```ts
{
  name: "clients.getClient",
  // One record per client; returns their ids.
  async seed(db, clientA, clientB) {
    return { a: idOfA, b: idOfB };
  },
  lookup: (db, scope, id) => getClient(scopeFor(scope), id),
}
```

For each client the harness reads its own id, which must return something, and then the other client's id, a random uuid that exists nowhere and a malformed id. All three must get exactly the same answer, result or error kind: an id the scope cannot see is answered like a missing one (`[foreign-differs]` otherwise), and a malformed id never reaches the database as an error of its own (`[malformed-differs]`).

A call only the admin may make that returns data (`getSettings`, `listClients`, and commands that hand something back, such as `setTemporaryPassword`) registers in `adminOnlyReads`. A client scope must get `ForbiddenError`, never data (`[not-forbidden]`), and an admin scope must not get it (`[admin-forbidden]`), so a function that always throws does not pass. The placeholder arguments reach no data and write nothing.

Registering is not optional. A static check (`checkScopedRegistration`, run by `tests/guardians/scoped-reads.test.ts`) finds every channel of a core's public surface with a parameter that accepts a `Scope`, or with a direct property that does (`{ scope: Scope }`); the type checker resolves re-exports and renames. A `Scope` nested two levels down is not followed. Each channel must be in `scopedReads`, `scopedLookups` or `adminOnlyReads`, or in `scopedExempt` with a reason of its own:

- An exemption is for a write or command that returns nothing or only ids. The checker reads its return type (awaited): `void`, `undefined`, `null`, or an object whose every property is `id` or ends in `Id` and holds a string, number or bigint. Anything else, a string, a boolean, a list or any other property, is `[exempt-returns-data]`: move it to `adminOnlyReads` if only the admin may call it.
- A write that a client scope may call with an id (`deleteConversation`, `updateAppearance`, `setAppearanceImage`) cites in its reason the test that proves another client's id is refused, by file and test name; a unit test checks the cited test exists.

A new channel that takes a `Scope` fails as `[unregistered]`; an entry for a channel that no longer exists or no longer takes one fails as `[stale-registration]` or `[stale-exemption]`. The check throws if the project has no `Scope` type to look for. None of this is ratchetable.

## ratchet.json

Known exceptions, `[{ "guardian": "imports", "key": "<violation key>", "reason": "…" }]`. Empty at the start, and it only shrinks:

- The metatest fails on entries that no longer match a violation, so a fixed exception has to be removed.
- `node tests/guardians/ratchet-shrinks.ts <base-ref>` fails on any entry missing from the base ref; CI runs it against the pull request's base branch, or `main` on pushes.
- Keys are fine-grained so one entry cannot cover new violations: an import cycle is keyed by all the files in it, and per-file findings by their occurrence (`file#2`).
- Only the static guardians (`imports`, `tables`, `migrations`, `surfaces`, `model-sdk`, `channels`) accept entries: data leaks and secrets in the public widget config are never accepted debt.

## Public widget config (guardian 7)

Each producer of the widget's public configuration registers a `{ name, produce }` in `tests/guardians/public-config.ts`; public URL keys are allowlisted by name in `publicUrlKeys` (`privacyUrl`, `legalUrl`, `logoUrl`, `avatarUrl`) and URLs under generic keys by path in `publicUrlPaths` (`poweredBy.url`, `texts.buttons[].value`).

## Panel authorization (guardian 10)

`tests/guardians/panel-auth.test.ts` reads, with the TypeScript 6 compiler API, these entry points:

- every exported function of a `page.tsx` or `route.ts(x)` under `src/app/(panel)/`, `generateMetadata` included;
- every export of a `"use server"` file under `src/app/`.

Each body opens with the check as a **top-level statement, awaited**:

- `await requireScope()`, `const x = await requireAdmin()`, or `const [p, x] = await Promise.all([params, requireAdmin()])`;
- outside any `if`, `try`, `&&`, `?:`, callback or other expression;
- the guard imported by name from a module ending in `_auth/access` (a local function with the same name checks nothing).

Before it, the only statements allowed are those that await `params` or `searchParams` (alone or in one `Promise.all`): no other call at all. Pages call `requireScope()`/`requireAdmin()` without arguments; the proxy forwards the requested path (`x-bubblechat-path`), so nothing has to be computed before the check.

`currentScope` reads the scope without enforcing it. It only counts as the check for the entries in `currentScopeEntries` (the login page and the password change page and action, which handle every status themselves).

Failures, by key suffix:

| Suffix | Meaning |
|---|---|
| `[no-check]` | no imported guard is called |
| `[late-check]` | something else comes before the check |
| `[misplaced-check]` | the guard is called, but not as an awaited top-level statement |
| `[current-scope]` | the entry opens with `currentScope` outside its list |
| `[unsupported-export]` | an export the guardian cannot follow: any non-type `export { … }`, with or without `from`, `export * from` or `export default <expression>` |
| `[inline-server-action]` | an inline `"use server"` function |

Exceptions live in `panelAuthExceptions` and `currentScopeEntries` in `tests/guardians/checks.ts`, keyed `file#export` with the reason. An entry that no longer matches fails the guardian (`[stale-exception]`, `[stale-current-scope]`). This guardian takes no ratchet entries: a missing authorization check is never accepted debt.