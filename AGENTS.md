# Usage Auto Resume

## Changes and reviews

Read the sections relevant to the task.

- **Reservations** — Check [behavior](docs/behavior.md) for scheduling, delivery, cancellation and recovery. For eligibility, distinguish [agent settings](docs/behavior.md#provider-and-agent-eligibility) from [account, billing and gateway checks](docs/accounts.md).
- **Implementation** — Use the [development guide](docs/development.md#how-the-plugin-works) to locate the owner of a change. When behavior changes, update its specification and test the affected outcomes.
- **Documentation** — Apply the [documentation tiers](CODING_STANDARDS.md#documentation-tiers). Keep the English and Korean READMEs aligned.
- **Review** — Check the diff against the requested outcome and the [coding standards](CODING_STANDARDS.md). Identify which requirement or standard supports each finding.

## Verification

Run commands from the repository root.

- During implementation, run `npm run test:focus -- <test files>` for the changed behavior and affected callers. Use `npm test` if the scope is unclear. Run `npm run typecheck` for type validation.
- Before handing off code, tests or build/test configuration, require a passing `npm run check` after the last relevant change. Reuse that result until another relevant change. See [additional checks](docs/development.md#choosing-a-check) for CLI, Paseo integration, upgrade and overload changes.
- For documentation-only changes, run `git diff --check`, check local links and anchors and verify changed claims against their sources.
- Report commands and results, including failures, blockers and what remains unverified.
