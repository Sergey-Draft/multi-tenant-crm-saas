# Contributing

## Workflow

1. Every change starts with an issue: goal, scope, acceptance criteria, labels.
2. Take an issue from **Backlog** on the [board](https://github.com/users/Sergey-Draft/projects/1), assign yourself, move it to **In progress**.
3. Branch off fresh `main`: `issue-<number>-<short-slug>`, e.g. `issue-47-import-worker`.
4. Commit in [Conventional Commits](https://www.conventionalcommits.org/) style and mention the issue: `fix: write imported rows to db (#47)`.
5. Open a pull request to `main` with `Closes #<number>` in the description, move the card to **In review**.
6. Merge after CI is green. The branch is deleted after merge, the card goes to **Done**.

One issue, one branch, one pull request. Keep branches short-lived.

## Branches

- `main` is always deployable, direct pushes are blocked
- `issue-<number>-<slug>` for regular work
- research goes into a **spike** issue: time-boxed, the result is a decision written in the issue, prototype code can be thrown away

## Labels

- `area:backend`, `area:frontend`, `area:infra`, `area:ai`, `area:security`
- `type:feature`, `type:bug`, `type:test`, `type:chore`, `type:docs`
- `spike`
