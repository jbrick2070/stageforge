# Rules for QA remediation subagents (c98cf40 audit)

- Repo: `D:\stageforge` (use absolute paths; your shell cwd resets elsewhere — always `cd /d/stageforge &&`).
- Audit text: `C:\Users\jeffr\Downloads\StageForge-QA-c98cf40\QA.md` (read only your sections). Supplied failing checks: `D:\stageforge\tests\qa\regressions.mjs` (run: `cd /d/stageforge && node --test --test-name-pattern "<ID>" tests/qa/regressions.mjs`). Never edit `tests/qa/*`; copy the relevant case into the permanent test file named below WITHOUT weakening its assertions.
- Read `D:\stageforge\AGENTS.md`. Never read `src/App.tsx`, `src/engine/StageEngine.ts` or any file >30 KB whole: `rg -n` then read line ranges.
- ONLY edit the files you are assigned. If a fix needs a change in a file you don't own (especially `src/App.tsx`), do NOT edit it — keep your module API backward compatible and write the exact required call-site change in your final report under "HANDOFF".
- Do NOT run `git commit`, `git add`, `git stash`, `git checkout` or anything that changes git state. Others are editing the same checkout. The coordinator commits.
- For every finding: reproduce first (a test that fails before your fix), then fix, then show it passes. Write tests from the finding's acceptance line. Keep tests in `tests/*.test.mjs` (node:test, run by `npm test`) or the named Playwright spec.
- Never raise thresholds, delete meaningful assertions, add blanket suppressions, or skip tests to get green.
- Frozen: `src/schemas/*`. Keep v1–v24+ show files loadable. If you change `presets.ts`, `demoLooks.ts` or `StageEngine.ts` in a way that changes normalized digests, update `tests/f6-lagoon.test.mjs` digests and say so.
- Safety: mocks and loopback only. Never arm real DMX/laser/network output. Preserve Electron sandbox/CSP/preload allowlist and viewer read-only boundaries.
- Playwright: set a unique `PW_PORT` (given in your brief). Leave no stray vite/playwright/electron processes (kill only PIDs you started).
- Before finishing run: `npx tsc --noEmit --pretty false` (must be clean) and the unit test files you touched (`node --import ./tests/support/vite-unit-defaults.mjs --test tests/<file>.test.mjs`).
- Final report (concise): per finding ID → status (fixed / partial / not fixed + why), files changed, tests added (name + file) with fail-before/pass-after evidence, any extra defects found and fixed, before/after numbers for perf items, HANDOFF notes for other owners.
