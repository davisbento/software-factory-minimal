# Software Factory Task Manager

> Build this with **tlc-implement**.
> Every criterion below becomes a check with a proof, referenced by its number. Nothing under
> `Unresolved` gets settled while building.

## Intent

Today the repository has no shared task state for the operator or for agents to inspect and change. The operator cannot see factory work grouped by its current stage, and external agents have no defined task-management interface. The source gives no usage or support-volume evidence beyond this absence.

The change is a local, single-user software-factory manager with a Next.js read-only board showing active tasks and a TypeScript MCP server that external agents use to create, get, list, update, move, and archive tasks. Docker Compose runs the complete local application, and SQLite stores task data across restarts. The factory does not launch or supervise agents in this task.

8 criteria in 4 slices · 13 one-way doors · 3 open, of which 0 block

## Criteria

### Board displays active factory work

1. Given active tasks whose statuses are `backlog`, `todo`, `in progress`, or `ready`, when the board view loads, then it renders four columns named exactly `backlog`, `todo`, `in progress`, and `ready`, and each task appears in the column matching its status.

### Agents create and inspect tasks through MCP

2. When an MCP client creates a task through `create_task`, then a subsequent `list_tasks` result contains that task as an active task.
3. When an MCP client calls `get_task` with a task ID, then the result contains the task with that ID, its `title`, its `description`, and its current `status`.

### Agents change task lifecycle through MCP
4. When an MCP client moves a task through `move_task` to any one of `backlog`, `todo`, `in progress`, or `ready`, then a subsequent `list_tasks` result reports the requested status and the board displays the task in the matching column.
5. When an MCP client updates a task through `update_task` with its ID, title, and description, then a subsequent `get_task` result contains the updated title and description while its status is unchanged.
6. When an MCP client archives an active task through `archive_task` with its ID, then the task no longer appears in the active `list_tasks` result or on any active board column, while its record remains in local application data.

### MCP reports actionable validation and lookup errors

7. If `create_task` or `update_task` is called without a required `title` or `description`, then the MCP tool result has `isError: true`, includes text content explaining the missing field, and includes structured error data with code `VALIDATION_ERROR` and `isRetriable: false`.
8. If `get_task`, `update_task`, `move_task`, or `archive_task` is called with an unknown task ID, then the MCP tool result has `isError: true`, includes text content explaining that the task was not found, and includes structured error data with code `TASK_NOT_FOUND` and `isRetriable: false`.

## States

```mermaid
stateDiagram-v2
    state "in progress" as in_progress
    backlog --> todo: move_task (4)
    backlog --> in_progress: move_task (4)
    backlog --> ready: move_task (4)
    todo --> backlog: move_task (4)
    todo --> in_progress: move_task (4)
    todo --> ready: move_task (4)
    in_progress --> backlog: move_task (4)
    in_progress --> todo: move_task (4)
    in_progress --> ready: move_task (4)
    ready --> backlog: move_task (4)
    ready --> todo: move_task (4)
    ready --> in_progress: move_task (4)
    backlog --> archived: archive_task (6)
    todo --> archived: archive_task (6)
    in_progress --> archived: archive_task (6)
    ready --> archived: archive_task (6)
```

## Out of scope

- launching, assigning, or supervising agents - external agents consume the MCP task tools in this first version
- a multi-user service, user accounts, or multi-user authorization - the first runtime is local and single-user
- board-side task creation, editing, or movement - the board is read-only; MCP is the mutation surface
- agent execution history, logs, or progress streaming - no agent execution is managed by this task
- permanent task deletion - archiving is the selected removal behavior

## Observable

| Surface | Decision | Landing |
| --- | --- | --- |
| screen `board` | empty state | Unresolved 1 |
| screen `board` | loading state | Unresolved 1 |
| screen `board` | error state | Unresolved 1 |
| screen `board` | unauthorised state | n/a - the first runtime is local and single-user with no multi-user authorization |
| screen `board` | density and ordering | Unresolved 1 |
| screen `board` | destructive-action confirmation | n/a - the board exposes no destructive actions |
| MCP tool `create_task` | input and response shape | 2, 7 |
| MCP tool `get_task` | task ID input and task response shape | 3, 8 |
| MCP tool `list_tasks` | response shape and active filtering | 2, 6 |
| MCP tool `move_task` | task ID, status input, response, and invalid-status error shape | 4, 8 |
| MCP tool `update_task` | task ID, title, description input, response, and validation error shape | 5, 7, 8 |
| MCP tool `archive_task` | task ID input, response, and already-archived error shape | 6, 8 |
| MCP tools | caller authorization | n/a - multi-user authorization is out of scope for the local single-user runtime |
| MCP tools | versioning and rate limit behavior | n/a - no versioning or rate limit requirement was stated for the local first version |

## Swept

- validation: 7, 8
- failure modes: 7, 8
- idempotency and retry: Unresolved 2
- authorization: n/a - local single-user runtime; multi-user authorization is out of scope
- concurrency and ordering: Unresolved 2
- data lifecycle: 6
- external-dependency failure: n/a - no outbound external dependency is specified; external agents call this system rather than the system calling another service
- state transitions: 4, 6
- observability: Unresolved 3

## Impact

| Front | What changes |
|---|---|
| domain | new term: `Task` - a unit of factory work that has one active workflow status or the `archived` state, exposed to the board and MCP clients |
| domain | new term: `Active task` - a task in exactly one of `backlog`, `todo`, `in progress`, or `ready`; archived tasks are not active |
| domain | new term: `MCP task manager` - the external-agent interface for task lifecycle operations; it does not launch agents |
| domain | new term: `Task status` - the workflow field controlled only by `move_task`; `update_task` cannot change it |
| stored data | new SQLite task data on a persistent Docker volume; there is no existing data to migrate |

## Decided

| Decision | Shape | Alternative rejected |
|---|---|---|
| Runtime boundary | local, single-user application | shared multi-user service - unnecessary complexity for the first learning-focused version |
| Active workflow statuses | exactly `backlog`, `todo`, `in progress`, and `ready` | a different status vocabulary - the requested board names define the first version |
| Status movement | any active task can move from any active status to any other active status through `move_task` | fixed workflow transitions - would constrain the ad-hoc factory before its workflow is learned |
| Board mutation boundary | board is read-only; MCP tools are the task mutation surface | interactive board mutations - duplicate control surfaces are not needed for the first version |
| Agent boundary | external agents consume MCP task tools; the application does not dispatch or supervise agents | active agent orchestration - outside the first task-manager slice |
| Task retirement | `archive_task` removes a task from active views while retaining its record in local application data | permanent deletion - loses factory history and was not selected for the first version |
| Web UI technology | Next.js application | another web UI framework - Next.js is the selected first-version web UI technology |
| MCP technology | TypeScript MCP server | another MCP implementation language - TypeScript is the selected first-version implementation language |
| Local runtime | Docker and Docker Compose run the complete application through one local command | manually starting separate processes - adds setup steps to the learning-focused local workflow |
| Local persistence | SQLite database stored on a persistent Docker volume and retained across application restarts | ephemeral process or container storage - loses task state on restart |
| Task contract | a task has `id`, `title`, `description`, and `status`; `create_task` accepts `title` and `description`, `get_task` accepts `id`, `update_task` accepts `id`, `title`, and `description`, and `move_task` accepts `id` and `status` | exposing extra mutable task fields - creates an API surface that was not requested |
| Task ownership of status | `status` is system-managed: new tasks start in `backlog`, and only `move_task` changes it; `update_task` changes only `title` and `description` | calling the field `step` or allowing general updates to change workflow state - makes the board lifecycle ambiguous |
| MCP tool-result errors | tool execution errors return `content` text, explicit `isError: true`, and `structuredContent.error` containing `code`, `message`, and application-level `isRetriable`; validation and not-found errors use `isRetriable: false` | throwing ordinary application exceptions or inventing a protocol-level error for a valid tool call - MCP defines tool execution errors in the result |
| TypeScript validation | Zod schemas validate every MCP tool input at the server boundary; the exposed MCP `inputSchema` remains equivalent JSON Schema | ad-hoc field checks - duplicates rules and can let the MCP schema drift from runtime validation |

## Surface

| Route | In | Out | Status | Criteria |
|---|---|---|---|---|
| MCP tool `create_task` | `title`, `description` | task with `id`, `title`, `description`, and `status` | success or tool execution error | 2, 7 |
| MCP tool `get_task` | `id` | task with `id`, `title`, `description`, and `status` | success or tool execution error | 3, 8 |
| MCP tool `list_tasks` | none | active task collection with `id`, `title`, `description`, and `status` | success or tool execution error | 2, 6 |
| MCP tool `move_task` | `id`, `status` | task with updated `status` | success or tool execution error | 4, 8 |
| MCP tool `update_task` | `id`, `title`, `description` | task with updated `title` and `description` | success or tool execution error | 5, 7, 8 |
| MCP tool `archive_task` | `id` | archived task result | success or tool execution error | 6, 8 |

## Sources

- user conversation - establishes the software-factory manager goal, the board statuses `backlog`, `todo`, `in progress`, and `ready`, the MCP task-management concept, local single-user scope, read-only board, any-to-any movement, the task fields and operation inputs, Zod validation, Next.js, TypeScript, Docker Compose, and SQLite persistence across restarts
- [MCP Tools specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) - **binding for the tool-result interface**: `content`, `isError`, `structuredContent`, and the distinction between protocol errors and tool execution errors
- `README.md` - repository identity only; it contains no additional requirements or implementation conventions

This task is the record of decision. If a linked document diverges, ask before building.

## Unresolved

| # | Kind | Question | Until answered |
|---|---|---|---|
| 1 | open | What board empty, loading, error, density, and ordering behavior should the operator see? Recommended default: explicit empty, loading, and retryable error states; compact task cards ordered by title ascending. | The board's non-success states and presentation details stay imprecise; criterion 1 remains the implemented success state. |
| 2 | open | What idempotency, retry, and concurrent-update behavior should apply when agents repeat or race `create_task`, `move_task`, `update_task`, or `archive_task`? Recommended default: a repeated create requires a new generated ID, last accepted update wins, and repeated archive is an idempotent success. | The task lifecycle works for a single call, but retry and concurrency guarantees remain open. |
| 3 | open | What minimum observability should the local app provide for task operations? Recommended default: structured local logs containing tool name, task ID when available, outcome, and error code, with no task description contents. | The feature can be verified functionally, but operational evidence for failures is not yet specified. |
