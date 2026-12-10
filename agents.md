# Software Factory Manager architecture

This repository contains a local, single-user software-factory manager. It
has a read-only web board, an MCP task-management server, and a Docker Compose
runtime.

## Architecture

```text
MCP client
   │ stdio
   ▼
mcp/ ───────────────┐
TypeScript MCP      │
server              │ shared SQLite file
                    ▼
              /data/tasks.sqlite
                    ▲
                    │
web/ ───────────────┘
Next.js board
   │ HTTP
   ▼
localhost:3000
```

### Web application

The `web/` directory contains the Next.js application.

- The board is read-only.
- The board renders the active task statuses `backlog`, `todo`, `in progress`,
  and `ready`.
- The `GET /api/tasks` route exposes active tasks to HTTP clients.
- The application reads SQLite through `better-sqlite3`.

The web container listens on port `3000`. Open
<http://localhost:3000> in a browser after starting the stack.

### MCP server

The `mcp/` directory contains the TypeScript MCP server.

- The server uses Streamable HTTP transport at `/mcp` on port `3001` by
  default.
- The server supports stdio when started with `MCP_TRANSPORT=stdio`, which is
  used by the local MCP Inspector workflow.
- MCP clients use the tools `create_task`, `get_task`, `list_tasks`,
  `move_task`, `update_task`, and `archive_task`.
- Zod validates every tool input at the server boundary.
- SQLite stores active and archived task records.
- The server uses the same database path as the web application.

The Compose configuration exposes host port `3001` for MCP clients. Agents
connect to `http://localhost:3001/mcp` when the Compose stack is running.

### Orchestrator

The `orchestrator` Compose service connects to the MCP server as a client. It
polls `todo` tasks, claims one task, creates an isolated git worktree, runs the
configured `FACTORY_WORKER_COMMAND`, and records the result through MCP. It is
idle when no worker command is configured.

- `FACTORY_WORKER_COMMAND` is the worker command executed in the task
  worktree.
- `docker compose logs -f orchestrator` shows live worker output.
- The web board shows the latest run status and failure message on each task.

### Persistence

Docker Compose bind mounts the ignored repository-local `data/` directory at
`/data` in both containers. Both services use:

```text
DATABASE_PATH=/data/tasks.sqlite
```

The data survives `make down`, `make clean`, container recreation, and image
rebuilds. The data is removed only by `make destroy`.

## Make commands

Run these commands from the repository root.

| Command        | Action                                                                       |
| -------------- | ---------------------------------------------------------------------------- |
| `make up`      | Build images and start the web and MCP containers in the background.         |
| `make down`    | Stop and remove the Compose containers. Keep SQLite data.                    |
| `make restart` | Stop, rebuild, and start the complete stack.                                 |
| `make build`   | Build both service images without starting containers.                       |
| `make inspect` | Build the MCP server and launch MCP Inspector against its stdio transport.  |
| `make logs`    | Follow logs from all services. Stop with `Ctrl-C`.                           |
| `make ps`      | Show the status of all Compose containers, including stopped ones.           |
| `make clean`   | Stop and remove containers and orphaned Compose resources. Keep SQLite data. |
| `make destroy` | Stop and remove containers, orphaned resources, and the SQLite volume.       |

Use `make destroy` only when you intentionally want to delete all local task
data.

## Service-specific development

Each service has its own package and test commands:

```sh
cd web
npm ci
npm test
npm run build
```

```sh
cd mcp
npm ci
npm test
npm run build
```

The production-like local runtime should use `make up` so both services read
the same persistent SQLite database.
