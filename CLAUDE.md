# SuperNow

Chrome extension (Manifest V3) for ServiceNow pages. Read `PLAN.md` fully before writing code. It is kept on this computer only: git ignores it, so never commit it or copy its text into a tracked file. Open `docs/palette-preview.html` for the look and behaviour; it is a mock-up with sample data, so do not copy its code structure.

## Rules

1. **No dead controls.** Never render a button, link or shortcut that does not work. Every control is in the inventory in `PLAN.md` section 2 and has a test.
2. **Work phase by phase.** Stop at the end of phase 0 and phase 1, and ask the user to test on a real instance. You cannot reach one yourself.
3. **Do not guess ServiceNow behaviour.** Items in `PLAN.md` section 14 are unconfirmed. Test them through Run check, and say what is still unconfirmed.
4. **Read-only,** except `setSessionTimeout(1440)`. Never submit a background script.
5. **Never log or store the session token.** Render instance data as text.
6. Only `core/storage` touches `chrome.storage`. Features never import from each other.
7. No real hostnames, instance names or record data in the repo. Use `mock.service-now.com`.
8. When the user changes a decision, update `PLAN.md` in the same change.
9. Work on a branch named `feature/<short_message>` from `main`, and merge it by pull request. Before every push, run `npm run format`, then `npm run check`.

## Commands

- `npm run dev`: development build with reload
- `npm run format`: formats every file with Prettier; run it before every commit and push
- `npm run check`: format check, type check, lint, unit tests, build, browser tests; must pass before you say a task is done
- `npm run zip`: installable zip

## Reporting

At the end of each phase, list what was built, the test results, what is not yet confirmed on a real instance, and the exact steps for the user to test it.
