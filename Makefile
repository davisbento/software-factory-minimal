.PHONY: up down restart build inspect logs ps clean destroy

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
