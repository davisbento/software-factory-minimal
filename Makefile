.PHONY: up down restart build orchestrator inspect logs ps clean destroy

up:
	mkdir -p data
	docker compose up --build -d

down:
	docker compose down

restart:
	docker compose down
	mkdir -p data
	docker compose up --build -d

build:
	docker compose build

orchestrator:
	mkdir -p data
	cd mcp && npm run build && DATABASE_PATH="$(CURDIR)/data/tasks.sqlite" MCP_URL="http://localhost:3001/mcp" FACTORY_REPOSITORY="$(CURDIR)" FACTORY_WORKTREE_ROOT="$(CURDIR)/.factory-worktrees" FACTORY_WORKER_MODE=opencode FACTORY_KEEP_WORKTREES=true FACTORY_CONCURRENCY="$${FACTORY_CONCURRENCY:-3}" OPENCODE_MODEL="$${OPENCODE_MODEL:-openai/gpt-5.6-luna#medium}" node dist/orchestrator-index.js

inspect:
	mkdir -p data
	cd mcp && npm run build && MCP_TRANSPORT=stdio DATABASE_PATH="$(CURDIR)/data/tasks.sqlite" npx --yes @modelcontextprotocol/inspector node dist/index.js

logs:
	docker compose logs -f

ps:
	docker compose ps -a

clean:
	docker compose down --remove-orphans

destroy:
	docker compose down --remove-orphans
	rm -f data/tasks.sqlite data/tasks.sqlite-shm data/tasks.sqlite-wal
