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

## Run the OpenCode worker

The Compose stack starts the web and MCP services only. The OpenCode worker runs
on the host so it can use the local OpenCode CLI, credentials, and isolated git
worktrees. Start the services first:

```sh
make up
```

Then run the worker in a second terminal:

```sh
make orchestrator
```

The worker polls the MCP server every five seconds, claims up to three `todo`
tasks, and runs one OpenCode process per claimed task. The task title and
description become the prompt. Worker output is written to the terminal running
`make orchestrator`, and the default worker keeps completed worktrees under
`.factory-worktrees/` for inspection.

Override the model or concurrency when needed:

```sh
OPENCODE_MODEL=openai/gpt-5.6-luna make orchestrator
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
