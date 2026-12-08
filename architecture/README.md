# Architecture guardians

`owners.json` is the single source of who owns what (see `core.md` §2 and §6 in the v1 work notes). The guardians in `tests/guardians/` read it and fail when the code disagrees. When a task creates a core, it adds the core here in the same change.

## owners.json

```jsonc
{
  "owners": {
    "<name>": {                        // lowercase letters and digits; also the <owner> of migration file names
      "kind": "platform | core | crosscut | composition | presentation",
      "paths": ["src/cores/<name>/**"], // globs relative to the repository root (** spans folders, * one segment)
      "tablePrefix": "abc_",           // owners with tables (platform, core, crosscut)
      "level": 0,                      // core only: 0..6
      "publicSurface": "src/cores/<name>/index.ts", // core only
      "channels": ["createThing"],     // core only: every value exported by index.ts
      "mayImport": ["styles"]          // presentation only: other presentation owners it may import
    }
  }
}
```

Migrations are owned by the owner in their name: `drizzle/NNNN_<owner>_<description>.sql`.

## ratchet.json

Known exceptions, `[{ "guardian": "imports", "key": "<violation key>", "reason": "…" }]`. Empty at the start; it only shrinks, since the metatest fails on entries that no longer match a violation. Only the static guardians (`imports`, `tables`, `migrations`, `surfaces`, `model-sdk`, `channels`) accept entries: data leaks and secrets in the public widget config are never accepted debt.

## Registries

- `tests/guardians/scoped-reads.ts`: each client-scoped read registers a `{ name, seed, read }` case (integration test, two seeded clients).
- `tests/guardians/public-config.ts`: each producer of the widget's public configuration registers a `{ name, produce }`; public URL keys are allowlisted in `publicUrlKeys`.