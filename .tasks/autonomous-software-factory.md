# Autonomous software factory

## Intent

Turn the current software-factory manager into an internal autonomous
development loop. The first version runs only against this repository and
processes one task at a time. External clients and repositories remain a later
phase.

The primary interaction model is:

```text
User
  |
  v
Conversational agent (MCP client)
  |
  | MCP over HTTP on localhost:3001
  v
Software-factory MCP server
  |
  v
SQLite task store and web board
```

You talk to an agent in natural language. When the conversation produces
work, the agent calls `create_task` on the software-factory MCP server. The
agent can also call `list_tasks`, `get_task`, `update_task`, and `move_task`
to inspect and manage the factory backlog.

The current code does not provide this network interaction yet. The MCP
process uses `StdioServerTransport` in `mcp/src/index.ts`. Although Docker
maps port `3001`, no network MCP listener currently binds to that port. The
first transport task below must replace or complement stdio with the MCP
HTTP transport supported by the installed SDK.

The current application already provides:

- A SQLite task store.
- MCP tools for creating and changing tasks.
- A read-only web board.
- Docker Compose for the local runtime.

It does not yet launch agents, isolate code changes, run verification, record
execution attempts, or recover work after a worker failure.

## Recommended first outcome

Build one bounded internal worker loop:

1. A human creates a task in `backlog`.
2. A human or planner moves an executable task to `todo`.
3. The orchestrator claims one `todo` task.
4. The orchestrator creates an isolated git worktree.
5. A configured coding-agent adapter implements the task.
6. The verifier runs the task's tests and build commands.
7. Passing work moves to `ready` for human review.
8. Retryable failures return to `todo` with an error and attempt count.
9. A human approves, rejects, or archives the result.

Start with one worker and one task at a time. This proves the complete loop
before adding concurrency, multiple agent roles, or external clients.

## Architecture

```text
                         +------------------+
                         |    Web board     |
                         | observe/review   |
                         +--------+---------+
                                  |
                         +--------v---------+
                         |  Task repository |
                         | SQLite initially |
                         +----+--------+----+
                              |        |
                  Agent MCP clients  Orchestrator
                                       |
                              +--------v---------+
                              |     Scheduler    |
                              +--------+---------+
                                       |
                              +--------v---------+
                              |  Agent runner    |
                              +--------+---------+
                                       |
                              +--------v---------+
                              | Worktree/tests   |
                              +--------+---------+
                                       |
                              +--------v---------+
                              |     Verifier     |
                              +------------------+
```

### Component responsibilities

#### Task repository

The repository is the source of truth for task state. It owns state
transitions, claims, leases, retries, and task metadata.

#### Orchestrator

The orchestrator polls for runnable tasks, claims work atomically, starts
runs, invokes workers, records results, and applies retry policy.

#### Agent runner

The agent runner adapts the orchestrator to a local coding agent or command
line tool. The orchestrator must depend on an interface rather than on one
model provider.

#### Workspace manager

The workspace manager creates one branch and worktree per run. Workers must
not edit the main working tree directly.

#### Verifier

The verifier runs approved commands, checks the resulting diff, and decides
whether the implementation satisfies the executable task contract.

#### Web board

The board remains an observation and review surface first. It should expose
worker, attempt, run, and failure information before it gains mutation
controls.

## Task lifecycle

Use the existing statuses with precise meanings during the first phase:

| Status | Meaning |
| --- | --- |
| `backlog` | Raw idea or task that is not yet executable. |
| `todo` | Task has acceptance criteria and can be run by a worker. |
| `in progress` | A worker has claimed the task and holds a lease. |
| `ready` | Implementation and automated verification passed; review is pending. |
| `archived` | Task is completed, rejected, or intentionally retired. |

The first implementation should not treat `ready` as fully completed. An
agent must not archive its own work without verification and the configured
review policy.

Later, add explicit `blocked`, `failed`, and `done` states if the workflow
needs to distinguish them from `archived`.

### State transitions

```text
backlog --triage----------------------> todo
todo --orchestrator claim-------------> in progress
in progress --verification passed-----> ready
in progress --retryable failure-------> todo
in progress --attempt limit reached---> blocked or human review
ready --human approval-----------------> archived
ready --changes requested--------------> todo
```

## Required data model

The current task shape contains only `id`, `title`, `description`, and
`status`. Autonomous execution requires additional metadata.

### Task fields

Add these fields incrementally:

```text
priority
task_type
project
acceptance_criteria
verification_command
attempt_count
max_attempts
claimed_by
lease_expires_at
current_run_id
last_error
created_at
updated_at
```

An executable task must define:

```text
Outcome:
Acceptance criteria:
Scope:
Constraints:
Verification:
```

The system can store these as structured fields while continuing to show a
human-readable description on the board.

### Execution runs

Store each worker attempt separately from the task:

```text
runs
----
id
task_id
agent_role
status
attempt
workspace_path
branch_name
started_at
finished_at
exit_code
commit_sha
summary
error
```

Useful run statuses are `queued`, `running`, `passed`, `failed`, `cancelled`,
and `timed_out`.

### Events

Add an event history after the first run model works. Events can include:

- `task_claimed`
- `agent_started`
- `command_started`
- `command_finished`
- `tests_passed`
- `tests_failed`
- `task_retried`
- `task_blocked`
- `task_approved`
- `task_archived`

## Claims, leases, and recovery

Task claims must be atomic so that two workers cannot process the same task.

The claim operation should behave like this:

```sql
UPDATE tasks
SET
  status = 'in progress',
  claimed_by = ?,
  lease_expires_at = ?,
  current_run_id = ?
WHERE id = ?
  AND status = 'todo';
```

The orchestrator continues only when exactly one row changes.

Each claim has a lease. The worker renews the lease while it runs. If the
worker crashes or stops renewing, the orchestrator can recover the task and
return it to `todo` or send it for human attention.

## Agent roles

Keep responsibilities bounded rather than creating one unrestricted agent.

### Planner

- Reads `backlog` tasks.
- Adds acceptance criteria and verification commands.
- Moves executable tasks to `todo`.
- Does not modify application code.

### Builder

- Claims a `todo` task.
- Works only in the assigned worktree.
- Modifies code and runs local checks.
- Produces a commit or patch.

### Verifier

- Runs tests, builds, and policy checks.
- Inspects the diff.
- Produces a pass or fail result.
- Does not change the task requirements silently.

### Reviewer

Keep this role human-controlled initially. The reviewer approves or rejects
`ready` work and decides whether it can be archived or retried.

## Implementation tasks

Create these tasks in the factory backlog in this order. Complete the
transport prerequisite before building the orchestrator.

### 0. Expose the MCP server over port 3001

Allow a conversational agent running outside the MCP container to connect as
an MCP client over the network.

**Acceptance criteria:**

- The MCP service listens on `0.0.0.0:3001` inside Docker.
- An MCP client can initialize a session over the configured HTTP transport.
- The client can call `create_task` and receive the created task.
- A task created by the client appears on the web board.
- The existing stdio inspector workflow either continues to work or has a
  documented replacement.
- Invalid requests return MCP errors without terminating the server.

Do not add authentication to the local-only first version. Bind the service
only to the local development environment until an authorization model exists.

### 1. Define the executable task contract

Add structured acceptance criteria, verification commands, task type,
priority, timestamps, and safe defaults for existing tasks.

**Acceptance criteria:**

- Existing task records continue to load.
- New fields have safe defaults.
- MCP responses expose executable task information.
- The orchestrator can determine whether a task is runnable without parsing
  arbitrary prose.

### 2. Consolidate the task repository

Create one shared task-domain and repository implementation for the MCP
server, web application, and orchestrator.

**Acceptance criteria:**

- The duplicate task-store implementations are removed or clearly retired.
- All components use the same status values and transition rules.
- Database initialization and migrations have one owner.
- Existing MCP and web tests continue to pass.

### 3. Add atomic claims and leases

Allow the orchestrator to claim exactly one `todo` task safely.

**Acceptance criteria:**

- Only `todo` tasks can be claimed.
- A second worker cannot claim the same task.
- Claims have an expiration time.
- Expired claims can be recovered.
- Claim state is persisted across process restarts.

### 4. Add execution runs and history

Persist every orchestration attempt independently from the task.

**Acceptance criteria:**

- Each attempt has a unique run ID.
- Runs record start time, finish time, status, error, and commit information.
- Failed runs remain inspectable.
- A task can identify its current run.

### 5. Build the internal orchestrator service

Add an `orchestrator` service to the local Compose runtime.

**Acceptance criteria:**

- The service polls only `todo` tasks.
- It supports concurrency of one.
- It claims tasks before running them.
- It creates a run record before invoking a worker.
- Process interruption does not permanently strand a task.

### 6. Add isolated worktree execution

Create one branch and worktree for each run.

**Acceptance criteria:**

- The worker never edits the main working tree directly.
- Worktree paths and branch names are recorded.
- Worktrees can be cleaned up after a run.
- Failed work remains available for inspection.

### 7. Add a local agent runner adapter

Invoke a configured local coding agent against the assigned task and
worktree.

**Acceptance criteria:**

- The agent receives the task contract and repository context.
- Commands have a timeout.
- Exit status and output are captured.
- The adapter can be replaced without changing the orchestrator.

### 8. Add verification and retry policy

Run tests and decide whether a task is ready, retryable, or blocked.

**Acceptance criteria:**

- Verification commands are recorded.
- Passing verification moves the task to `ready`.
- Retryable failures return the task to `todo`.
- Maximum attempts are enforced.
- Permanent failures require human attention.

### 9. Expose execution state on the board

Show enough run information for a human to supervise the factory.

**Acceptance criteria:**

- The board shows the worker, attempt count, and current run.
- The board shows the latest failure summary.
- The board distinguishes `ready` review work from ordinary active work.
- The board remains read-only during this phase.

### 10. Dogfood the factory on itself

Run a small software-factory task through the complete internal loop.

Good first dogfood tasks include adding a task execution timestamp, showing
task IDs on the board, or adding a service health check.

The first dogfood task must be small and easy to verify. It must not attempt
to build the entire orchestrator in one run.

## Safety requirements

The internal factory must have bounded permissions:

- Run one worker at a time initially.
- Use an isolated worktree for every run.
- Apply command timeouts.
- Allow only approved repositories and commands.
- Do not provide production credentials to workers.
- Record agent output and verification results.
- Require human approval before merging or archiving work.
- Limit the number of retries and child tasks.
- Keep failed work available for inspection.

Do not allow the factory to create unlimited follow-up tasks. Add a task
budget, maximum child count, or human approval rule before enabling automatic
task generation.

## External-client phase

The conversational agent is already an MCP client in the local workflow. The
first network transport is therefore an internal requirement, not a later
external-client feature.

External customers and repositories should use the same task and run
contracts only after the local loop is reliable. They require additional
boundaries:

- `project_id` and repository configuration.
- Repository and worktree isolation.
- Authentication and authorization.
- Per-client policies and concurrency limits.
- Secret management.
- Network MCP transport.
- Usage and cost tracking.
- A multi-user database when SQLite is no longer sufficient.

The current MCP server uses stdio. The reserved port does not make it a
network service. Add the local HTTP transport first, then add authentication,
authorization, and tenant isolation before exposing it beyond the local
development environment. Stdio can remain available for local inspection if
that is useful.

## Current codebase notes

- `mcp/src/task-manager.ts` currently owns the active task lifecycle.
- `mcp/src/server.ts` exposes CRUD and status movement, but no execution.
- `mcp/src/task-store.ts` contains a second task-store implementation that
  should be consolidated before orchestration.
- `web/src/lib/tasks.ts` independently opens SQLite and recreates part of the
  schema.
- `docker-compose.yml` currently runs only the web and MCP services.
- `.tasks/software-factory-manager.md` explicitly leaves agent execution out
  of scope for the MVP.

## Decision

Build the internal single-worker loop first:

```text
executable task
  -> atomic claim
  -> isolated worktree
  -> local agent
  -> automated verification
  -> recorded run
  -> ready for human review
```

Do not begin with external customers, multiple workers, automatic deployment,
or a fully autonomous planner. First prove this internal loop:

```text
user conversation
  -> agent calls MCP on port 3001
  -> task enters the factory backlog
  -> orchestrator claims and runs the task
  -> verifier records the result
  -> human reviews the output
```

The internal loop will provide the evidence needed to design those
capabilities safely.
