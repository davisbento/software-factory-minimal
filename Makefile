.PHONY: up down restart build logs ps clean destroy

up:
	docker compose up --build -d

down:
	docker compose down

restart:
	docker compose down
	docker compose up --build -d

build:
	docker compose build

logs:
	docker compose logs -f

ps:
	docker compose ps -a

clean:
	docker compose down --remove-orphans

destroy:
	docker compose down --remove-orphans --volumes
