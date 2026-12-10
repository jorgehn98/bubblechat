# Contributing

Thanks for your interest in BubbleChat. Issues and pull requests are welcome.

## Before you start

- **Security problems** go through [SECURITY.md](SECURITY.md), never a public issue.
- For a bug, open an issue with the version (shown at `/source`), what you did, what you expected and what happened. Do not paste real conversations, contacts or keys.
- For a feature or a larger change, open an issue first to agree on the approach: each domain ("core") owns its rules and data, and its decisions are recorded in `docs/cores/` and `docs/decisions/`.

## Making a change

1. Set up the project as described in [Development](README.md#development).
2. Keep the change small and focused on one thing, and follow the layout in [Project layout](README.md#project-layout): other code uses a core only through its `index.ts`, and the guardians in `tests/guardians/` check those boundaries.
3. Add or update tests for the behaviour you change. Panel styles use only the tokens in `src/styles/tokens.css` (see [DESIGN.md](DESIGN.md)), and every user-facing text exists in Spanish and English.
4. Run `pnpm validate` (typecheck, lint, tests, build and the widget size budget). The CI runs the same, plus a secret scan.
5. Write commit messages in the [Conventional Commits](https://www.conventionalcommits.org/) style (`fix(widget): …`, `feat(knowledge): …`).

Code, identifiers, comments, the README and this file are in English. The decision records in `docs/` are in Spanish.

## License

BubbleChat is licensed under the [AGPL-3.0](LICENSE). By submitting a contribution you agree that it is licensed under the same terms.
