# ClaudeMotionStudio: start/stop the server (UI + video agent scheduler) on this Mac.
# make setup | doctor | start | stop | restart | status | logs | pause | resume | open | login-link

# PORT: from the environment, else .env, else 4322
ENV_PORT := $(shell sed -n 's/^PORT=\([0-9][0-9]*\).*/\1/p' .env 2>/dev/null | tail -1)
PORT ?= $(or $(ENV_PORT),4322)
PID  := data/studio.pid
OUT  := data/studio.out.log
ERR  := data/studio.err.log
URL  := http://localhost:$(PORT)
MATCH := bun src/server/index.ts --studio

.PHONY: setup doctor start stop restart status logs pause resume open build login-link

# First-run wizard (checks, installs what is missing, .env, database, start). doctor = report only.
setup:
	@./setup

doctor:
	@./setup --check

build:
	@bun run build >/dev/null 2>&1 && echo "UI built" || (echo "UI build failed"; bun run build; exit 1)

start: build
	@if pgrep -f "$(MATCH)" >/dev/null; then echo "already running (pid $$(pgrep -f '$(MATCH)' | head -1))"; exit 0; fi; \
	mkdir -p data; \
	NODE_ENV=production PORT=$(PORT) nohup $(MATCH) >> $(OUT) 2>> $(ERR) & echo $$! > $(PID); \
	for i in $$(seq 1 30); do curl -s -m 1 $(URL)/api/settings >/dev/null && break; sleep 1; done; \
	if curl -s -m 2 $(URL)/api/settings >/dev/null; then echo "started on $(URL) (pid $$(cat $(PID)))"; else echo "failed to start, see $(ERR)"; tail -20 $(ERR); exit 1; fi

# Refuses while the video agent is running (stopping kills the run). FORCE=1 to stop anyway.
stop:
	@if [ -z "$(FORCE)" ] && curl -s -m 2 $(URL)/api/video 2>/dev/null | grep -q '"running":true'; then echo "video agent is running: wait for it, or make $(MAKECMDGOALS) FORCE=1 (kills the run)"; exit 1; fi
	@if [ -f $(PID) ] && kill -0 $$(cat $(PID)) 2>/dev/null; then kill $$(cat $(PID)); fi; \
	pkill -f "$(MATCH)" 2>/dev/null; \
	for i in $$(seq 1 10); do pgrep -f "$(MATCH)" >/dev/null || break; sleep 1; done; \
	pgrep -f "$(MATCH)" >/dev/null && pkill -9 -f "$(MATCH)"; \
	rm -f $(PID); echo "stopped"

restart: stop start

status:
	@PORT=$(PORT) bun scripts/status.ts

logs:
	@tail -f $(OUT) $(ERR)

pause:
	@curl -s -m 5 -X PUT -H 'content-type: application/json' -d '{"paused":true}' $(URL)/api/settings >/dev/null && echo "scheduler paused (server still up)"

resume:
	@curl -s -m 5 -X PUT -H 'content-type: application/json' -d '{"paused":false}' $(URL)/api/settings >/dev/null && echo "scheduler resumed"

open:
	@if command -v open >/dev/null; then open $(URL); else xdg-open $(URL); fi

# Login link (with STUDIO_TOKEN) for a device outside this Mac and Tailscale. Prints to this terminal only.
login-link:
	@bun scripts/login-link.ts
