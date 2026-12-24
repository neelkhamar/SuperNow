# Contributing to SuperNow

## Set up

You need Node.js 22 or newer.

```sh
npm install
npx playwright install chromium   # once, for the browser tests
npm run dev
```

`npm run dev` opens a browser with the extension loaded, and reloads it as you edit.

## Commands

| Command                | What it does                                                              |
| ---------------------- | ------------------------------------------------------------------------- |
| `npm run dev`          | Development build that reloads as you edit                                |
| `npm run format`       | Formats every file with Prettier                                          |
| `npm run format:check` | Lists the files that are not formatted, and changes nothing               |
| `npm run typecheck`    | Type check                                                                |
| `npm run lint`         | ESLint, with no warnings allowed                                          |
| `npm test`             | Unit tests                                                                |
| `npm run build`        | Production build in `dist/chrome-mv3`                                     |
| `npm run test:e2e`     | Browser tests on the last production build                                |
| `npm run check`        | All of the above except `dev` and `format`, in order, from `format:check` |
| `npm run zip`          | The extension folder and the zip file, in `dist/`                         |

## Make a change

1. Create a branch from `main` named `feature/<short-description>`, such as `feature/list-query-filter`.
2. Make the change, with tests.
3. Add a line to [CHANGELOG.md](CHANGELOG.md) if users will notice it.
4. Run `npm run format`, then `npm run check`.
5. Push the branch, open a pull request to `main` and fill in the template.

Write commit subjects as an instruction, such as "Add the list query filter". Use the body to say why.

Prettier formats every file, with the settings in [.prettierrc.json](.prettierrc.json). Your editor can format on save with the Prettier extension; it reads the same settings.

### Checks on every pull request

GitHub Actions runs the [CI workflow](.github/workflows/ci.yml) on every pull request, in four jobs:

| Job                       | What it runs                                  |
| ------------------------- | --------------------------------------------- |
| Lint and formatting       | `npm run format:check`, then `npm run lint`   |
| Type check and unit tests | `npm run typecheck`, then `npm test`          |
| Browser tests             | The build, then the browser tests             |
| Speed tests               | The build, then the speed tests, on their own |

The **All checks** job passes only when all four pass, and `main` accepts a pull request only then. A failed check blocks the merge until a new commit on the branch fixes it. Nobody can push to `main` directly.

If a check fails, open the run from the pull request. The browser and speed jobs attach their test results to the run.

## Rules

- **No dead controls.** Every button, link and shortcut works, or is not shown. Each one has a test in `tests/e2e/inventory.spec.ts`.
- **Read-only.** The only change SuperNow may make on an instance is `setSessionTimeout(1440)`. It never submits a background script.
- **Keep the session token private.** Never log, store or show it.
- **Show instance data as text.** Never use `innerHTML` or `dangerouslySetInnerHTML`.
- **No real data.** Use `mock.service-now.com` in code, tests and screenshots.
- **Do not guess how ServiceNow behaves.** Add a step to Run check that tests it on a real instance.

## Structure

| Folder                      | What it holds                                                              |
| --------------------------- | -------------------------------------------------------------------------- |
| `entrypoints/`              | What Chrome loads: the service worker, content scripts and extension pages |
| `features/`                 | One folder per feature                                                     |
| `core/`                     | ServiceNow client, storage, messaging and settings                         |
| `ui/`                       | Shared interface parts and styles                                          |
| `tests/unit/`, `tests/e2e/` | Unit tests and browser tests                                               |
| `tests/mock/`               | The simulated ServiceNow instance                                          |

`features/` may import from `core/` and `ui/`, but never from another feature. Only `core/storage` uses `chrome.storage`. ESLint checks both.

Some comments mention sections of `PLAN.md`. That is the maintainer's build plan, which is not in this repository. You do not need it to contribute.

## Release

1. Set the new version in `package.json` with `npm version <version> --no-git-tag-version`.
2. Add the version and date to [CHANGELOG.md](CHANGELOG.md), and update the version in [README.md](README.md).
3. Merge to `main`, then push a tag such as `v0.4.0`.

GitHub Actions tests the tag, builds the zip and attaches it to a new release.
