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

The Compose stack includes a single-worker orchestrator. It stays idle until
`FACTORY_WORKER_COMMAND` is set. The command runs inside an isolated git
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

## Runtime contract

- `web/` is a Node application with `npm ci`, `npm run build`, and `npm start`.
- `mcp/` is a TypeScript Node application with the same npm lifecycle commands.
- The MCP service uses Streamable HTTP on `/mcp` by default and supports stdio
  through `MCP_TRANSPORT=stdio`.
- The web service listens on container port `3000` and the MCP service on
  container port `3001`.
- Both services bind to all container interfaces and use `/data/tasks.sqlite`
  for SQLite storage.
