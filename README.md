# software-factory-minimal

## Run locally

After the `web/` and `mcp/` applications are present, start the complete local
application with one command:

```sh
docker compose up --build
```

The board is available at <http://localhost:3000>. The MCP service exposes a
Streamable HTTP endpoint at <http://localhost:3001/mcp> for conversational
agents and other MCP clients. Run `make inspect` to connect the MCP Inspector
through the local stdio compatibility mode. Set `WEB_PORT` or `MCP_PORT` when
either host port is already in use.

Both services receive the same `DATABASE_PATH` (`/data/tasks.sqlite`) and bind
mount the ignored local `data/` directory. The MCP Inspector also uses
`data/tasks.sqlite`, so tasks created through the Inspector appear in the web
board. Task data remains available when containers are recreated. Stop the
application with `Ctrl-C`; remove the persistent data only when intentionally
resetting local state:

```sh
make destroy
```

## Run the internal orchestrator

The Compose stack includes a generic orchestrator with a default concurrency of
three workers. It stays idle
until `FACTORY_WORKER_COMMAND` is set. The command runs inside an isolated git
worktree for the claimed task, with these environment variables available:

- `FACTORY_TASK_ID`
- `FACTORY_TASK_TITLE`
- `FACTORY_TASK_DESCRIPTION`
- `FACTORY_WORKSPACE`

For example, run the MCP test suite as the worker command:

```sh
FACTORY_WORKER_COMMAND='cd mcp && npm test' make restart
```

Watch live worker output with:

```sh
docker compose logs -f orchestrator
```

The web board at <http://localhost:3000> shows the latest run on each task.
Passing runs move the task to `ready`. Failed runs return the task to `todo`
and show the failure message on the task card. Expired worker leases appear as
timed-out runs.

### Run the OpenCode worker

The fixed OpenCode worker runs on the host so it can use the local OpenCode CLI
and credentials. Start the web and MCP services first:

```sh
make up
```

Then run the worker in a second terminal:

```sh
make orchestrator
```

It polls the MCP server every five seconds, claims up to three `todo` tasks, and
runs one OpenCode process per claimed task:

```sh
opencode --standalone --print-logs run --model openai/gpt-5.6-luna#medium --auto "...task prompt..."
```

The task title and description become the prompt. The OpenCode process runs in
the task's isolated worktree. The default worker keeps that worktree after the
run so its changes can be inspected under `.factory-worktrees/`.

Override the model when needed:

```sh
OPENCODE_MODEL=openai/gpt-5.6-luna make orchestrator
```

Use `docker compose logs -f orchestrator` only for the Compose worker. The
host-side OpenCode worker writes its output to the terminal running `make
orchestrator`.

Override the number of concurrent workers when needed:

```sh
FACTORY_CONCURRENCY=1 make orchestrator
```

## Runtime contract

- `web/` is a Node application with `npm ci`, `npm run build`, and `npm start`.
- `mcp/` is a TypeScript Node application with the same npm lifecycle commands.
- The MCP service uses Streamable HTTP on `/mcp` by default and supports stdio
  through `MCP_TRANSPORT=stdio`.
- The web service listens on container port `3000` and the MCP service on
  container port `3001`.
- Both services bind to all container interfaces and use `/data/tasks.sqlite`
  for SQLite storage.
