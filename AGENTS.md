# Agent notes

## Testing

- Test behaviour through public interfaces (exported functions, `Mover`, rendered UI). Don't test private helpers, constants, type shapes or calls to a mock that only pass through.
- One test per behaviour or branch. If two tests would fail for the same reason, keep one.
- Prefer table-driven tests (`it.each` or a loop over cases) to copied test bodies.
- Don't test trivial code (getters, constants) or framework/library behaviour (React, Electron, exifr, Node `fs`).
- A regression test names its bug in its title (ticket id or a short description).
- No snapshots, `.only`, `.skip`, `.skipIf`, `.runIf` or `.todo`.

### Before adding a test

Write the outcome in the commit message as one of:

- **New test:** name the one failure a user or caller could see (a wrong path on the drive, a partial file left behind, a resume that re-copies, a screen stuck on "running") and say which existing tests you searched and why none would fail for it. Search `tests/` by the function or component name, the error text and the behaviour.
- **Cited existing test:** file and test title of the test that already fails if this breaks. That is a complete answer; don't add a second test.
- **No test needed:** the change is trivial, framework or constant code, has no observable behaviour (rename, docs), or is already enforced by a named type or lint check.

A new test needs red/green evidence: it fails without the change, for the named failure, and passes with it. Do it safely: revert only the `src/` part of the change in this worktree (`git diff HEAD~1 -- src | git apply -R`), run `npx vitest run <file> -t '<title>'`, read the failure to check it is the new assertion and not an import or setup error, then `git checkout -- src`. Red/green runs use temp folders and an injected query executor only, never a real Photos library or a real external drive.

When you add or change tests, run `npx vitest run` before and after and put both `Duration` lines in the commit message, and run the new test at least three times. A test that depends on the clock, random values, the network, test order or shared files gets fixed time, fixed values or its own temp folder before it merges. A flaky test is fixed, or removed with its failure still covered by a named test; never retried until green.

### Guards that stay

Cut or weaken a test only when the code it guards was deleted, another named test fails for the same failure, or the contract was retired by a named ticket. Size, speed or overlap is never enough for these, which are the only tests for their failure:

- Every file of an item copied; no overwrite; no removal without a re-verified copy or when sharing is shared or unknown; nothing written through a symlink; resume after a torn log; damaged log refused; unplugged or full drive stops the run; unsafe destinations refused; tests cannot reach the real Photos library (`tests/mover.test.ts`).
- Items, sizes and unknowns read from a Photos-shaped database (`tests/libraryMap.test.ts`).
- Metadata read leaves the file unmodified (`tests/metadata.test.ts`).
- A stopped or failed run shown with its reason, and deleting without a copy needs its own confirmation (`tests/App.test.tsx`).
- A stale review starts nothing; a Move item is never removed, also after a crash at any step (`tests/moveHandlers.test.ts`, `tests/mover.test.ts`).
- No-comment lint rule (`tests/lint.test.ts`) and the snapshot, skip and focus checks (`tests/testChecks.test.ts`).

### Test checks

`npm test` runs `eslint .` and `scripts/check-test-budget.mjs` first. The script fails on snapshots and on focused, skipped, conditional or todo tests anywhere under `tests/`. It prints the number of test cases and lines but does not limit them: ICLOUDMOVE-21 retired the temporary ceiling from ICLOUDMOVE-18.

## Comments

- No code comments. `eslint .` fails on any comment, including `eslint-disable`, and inline config is turned off. Say it with names, types and tests; if code needs a comment to excuse it, fix the code.

## Code Review Rules

Reviewers enforce the rules above and these. An `AGENTS.md` in a subfolder adds rules for that folder only.

### Blockers

- `npm test` fails: lint, the test checks script or vitest.
- Any code comment, or a change that loosens the no-comment lint rule.
- A fix or feature with no new test, no cited existing test and no stated reason it needs none ("Before adding a test"); or a bug fix without a regression test that fails without the fix and names the bug in its title.
- A test that breaks the Testing rules: tests a private helper, constant or pass-through mock; duplicates another test; uses a snapshot or a focused, skipped, conditional or todo test.
- A test that needs red/green evidence ("Before adding a test") committed without it, or with red that fails for another reason.
- A guard in "Guards that stay", or any other contract, security or regression test, cut or weakened without naming the deleted code, the retired contract or another test that fails for the same failure.
- A write to the Photos library other than `PHAssetChangeRequest.deleteAssets` in `native/photos-helper.swift`. `Photos.sqlite` is opened `-readonly`, and nothing inside the library package is read by the copy.
- Any path that removes an item from a move without every one of its files re-read from the drive and matching the recorded SHA-256.
- A copy that can leave a partial or unverified file under its final name, or that overwrites a file.
- A move error that is swallowed or leaves the UI on "running" instead of showing the failure.
- A corrupt or unreadable move log treated as empty instead of failing loudly.
- The window sending file paths that the main process then copies from or writes to.
- A run that does more than its review listed, or a change of an item's action after it started.
- A test that can reach the real Photos library.
- `contextIsolation` turned off, `nodeIntegration` turned on, or Node APIs exposed to the renderer other than through the typed `desktopApi` bridge in `src/preload`.
- An IPC channel name written as a string instead of taken from `IPC_CHANNELS`.

### Tests expected

- Move behaviour through `Mover` with the fake Photos adapter and real temp folders.
- UI changes through the rendered component with Testing Library: what the user sees and clicks.
- Scanner changes through `readLibraryMap` with an injected query executor; metadata changes against real files in a temp folder, not mocks of `exifr` or `fs`.

### Must fix

- A new test that catches no failure an existing test does not already catch: cite that test and ask for the new one to go. Never ask for more tests without naming the failure that is not caught.

### Not blockers

- Style the linter accepts, naming preferences, and refactors outside the change. Note them; don't hold the change for them.
