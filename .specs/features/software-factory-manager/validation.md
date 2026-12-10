# Validation report: Software Factory Manager

## Validation: PASS

**VERDICT: PASS** — criteria 1–8 are implemented with evidence in the current tree. The
web and MCP tests/builds pass, Docker Compose validates, and both service images
build successfully.

The verifier did not modify product code. The only intended working-tree change
from this verification is this report; pre-existing repository status showed
tracked root files deleted before verification (`git status --short`).

## Evidence-or-zero by criterion

| Criterion | Verdict | Evidence |
|---|---|---|
| 1. Board displays active factory work | PASS | `web/src/app/page.tsx:14-30` renders four columns from `TASK_STATUSES`; `web/src/lib/tasks.ts:5` defines the exact four names, `:33-44` reads only active statuses, and `:46-54` groups each task by matching status. `web/src/lib/tasks.test.ts:5-20` checks all four columns and placements. |
| 2. Create then list through MCP | PASS | `mcp/src/server.ts:57-61` routes `create_task` and `list_tasks`; `mcp/src/task-manager.ts:35-50` persists new backlog tasks and lists non-archived tasks. `mcp/test/server.test.ts:16-21` performs the create/list assertion. |
| 3. Get returns the complete task | PASS | `mcp/src/task-manager.ts:43-47` selects `id`, `title`, `description`, and `status`; `mcp/src/server.ts:59` exposes it through `get_task`. `mcp/test/server.test.ts:23-27` asserts the complete returned contract. |
| 4. Move updates status and board reflects it | PASS | `mcp/src/server.ts:10,61` constrains and dispatches active statuses; `mcp/src/task-manager.ts:59-63` updates and re-reads the task. `mcp/test/server.test.ts:29-34` covers every active target status. The board reads the same `DATABASE_PATH` and renders status columns (`web/src/lib/tasks.ts:15,33-40`; `web/src/app/page.tsx:15-23`). |
| 5. Update changes fields but preserves status | PASS | `mcp/src/task-manager.ts:53-57` updates only title/description; `mcp/src/server.ts:62` dispatches that operation. `mcp/test/server.test.ts:36-41` moves to `ready`, updates both fields, and asserts status remains `ready`. |
| 6. Archive removes active visibility but retains record | PASS | `mcp/src/task-manager.ts:65-69` sets `archived` without deleting; `:49-50` excludes archived tasks from active listing. `mcp/test/server.test.ts:43-50` asserts archive, empty active list, and retained `get_task` record. |
| 7. Validation errors have the exact actionable shape | PASS | Zod boundary schemas require non-empty title/description (`mcp/src/server.ts:7-10`); `:49-53` produces a missing-field message; `:25-30` returns `isError: true`, text `content`, and `structuredContent.error` with `code` and `isRetriable: false`. `mcp/test/server.test.ts:65-71` checks create and update missing-field cases. |
| 8. Unknown IDs have the exact actionable shape | PASS | `mcp/src/task-manager.ts:43-47` throws `TaskNotFoundError` with a not-found message; `mcp/src/server.ts:66-68` maps it to `TASK_NOT_FOUND`, and `:25-30` supplies `isError: true`, text content, and `isRetriable: false`. `mcp/test/server.test.ts:73-80` covers get/update/move/archive unknown IDs. |

## Shared SQLite persistence

PASS. Compose mounts the same named `sqlite-data` volume into both services at
`/data` (`docker-compose.yml:12-13,27-31`) and gives both services the same
`DATABASE_PATH=/data/tasks.sqlite` (`docker-compose.yml:6-8,21-23`). The web
process opens that path (`web/src/lib/tasks.ts:15-22`), while the MCP process
passes the environment path to its SQLite manager (`mcp/src/index.ts:3-6`;
`mcp/src/task-manager.ts:76-78`). MCP reopen persistence is directly tested by
`mcp/test/server.test.ts:52-63`.

The two services create compatible `tasks` tables: MCP declares the status
constraint at `mcp/src/task-manager.ts:25-31`, and web reads the same four active
status values at `web/src/lib/tasks.ts:5,38-40`.

## Executed gates

- Web: `npm test` — **1 test passed**; `npm run build` — **passed**.
- MCP: `npm test` — **15 tests passed**; `npm run build` — **passed**.
- Runtime: `docker compose config` — **passed**; confirms one shared named volume
  and shared database path.
- Images: `docker compose build` — **passed** for both `mcp` and `web` images.

## Discrimination sensor

PASS. In an isolated scratch copy of `mcp`, the verifier changed the error
constructor from `isError: true` to `isError: false`. The unmodified tests killed
the mutant: **6 failed, 9 passed**, including both validation cases and all four
unknown-ID cases. The real tree was not changed by the sensor.

## Ranked gaps and limitations

1. **Medium — no browser-level board integration test.** The board test covers
   grouping only (`web/src/lib/tasks.test.ts:5-20`); no test starts Next.js,
   creates via MCP, and asserts the rendered board. Source-level shared-path
   evidence and the passing service builds support the criterion, but this is
   the largest missing end-to-end check.
2. **Low — no live two-container restart exercise.** Compose config and image
   builds pass, and SQLite reopen persistence is tested in-process, but this
   verification did not start the full stack with a disposable Docker volume
   and restart it.
3. **Low — MCP tests exercise `TaskManager` directly rather than the stdio MCP
   transport.** `mcp/test/server.test.ts:6,67-79` verifies `executeTool`; the
   exact result shape is therefore proven at the dispatch layer, not through a
   serialized client session.

These are coverage gaps, not observed criterion failures.

## Unresolved decisions check

No Unresolved decision was formally settled by the implementation. Unresolved 2
(retry/idempotency/concurrency) and Unresolved 3 (minimum observability) remain
unspecified and are not implemented as guarantees. Unresolved 1 remains open as
an explicit loading/error/density decision: the board has the natural empty
render but no explicit loading/error UI (`web/src/app/page.tsx:5-34`).

There is an incidental ordering choice visible in the code: MCP uses insertion
order (`mcp/src/task-manager.ts:49-50` has no `ORDER BY`) and the board receives
that query order (`web/src/lib/tasks.ts:33-44` also has no ordering). This is
reported rather than treated as a settled product decision; the task explicitly
left density and ordering unresolved.
