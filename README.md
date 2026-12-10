# software-factory-minimal

## Run locally

After the `web/` and `mcp/` applications are present, start the complete local
application with one command:

```sh
docker compose up --build
```

The board is available at <http://localhost:3000>. The MCP service uses stdio;
run `make inspect` to connect the MCP Inspector. Host port `3001` is reserved
for a future network transport. Set `WEB_PORT` or `MCP_PORT` when either host
port is already in use.

Both services receive the same `DATABASE_PATH` (`/data/tasks.sqlite`) and bind
mount the ignored local `data/` directory. The MCP Inspector also uses
`data/tasks.sqlite`, so tasks created through the Inspector appear in the web
board. Task data remains available when containers are recreated. Stop the
application with `Ctrl-C`; remove the persistent data only when intentionally
resetting local state:

```sh
make destroy
```

## Runtime contract

- `web/` is a Node application with `npm ci`, `npm run build`, and `npm start`.
- `mcp/` is a TypeScript Node application with the same npm lifecycle commands.
- The web service listens on container port `3000` and the MCP service on
  container port `3001`.
- Both services bind to all container interfaces and use `/data/tasks.sqlite`
  for SQLite storage.
