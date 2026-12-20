# Working on weather-mcp

<!-- standards:shared:begin (do not edit down to the end marker: tools/sync_templates.py rewrites this text) -->

For every agent session in this repository, from murphy360/standards (templates/AGENTS.md). See also "This project".

## How work arrives

The owner hands out work as a ticket (or "the next ticket in the milestone"). The milestone's description carries the
RUN ORDER: take the first open ticket in it that is not assigned to the owner and is not an epic. Read the whole
ticket, including its "For the implementer" section; a ticket has the sections of `.github/ISSUE_TEMPLATE/ticket.md`.
If a decision the owner reserved is unclear, ask in one comment on the ticket and take the next one; never guess. Say
on the ticket, in one comment, that you started and which branch.

## Where and how to work

- Never change the branch of the main checkout: the owner may be using it. Work in a scratch worktree:
  `git worktree add -b <type>/<short-name> /tmp/<project>-wt/<short-name> origin/main`
  (types: feat/, fix/, docs/, ci/, deploy/). Remove the worktree when the PR is open.
- Sign in to GitHub as this agent's own GitHub App, never with the owner's login (murphy360/standards,
  "Agent identities"). Cut a version only when the owner says so in this session.
- Never `git stash`: a checkout's worktrees share one stash stack, so sessions collide. Commit what you need to keep.
- Never `git reset --soft` or `--hard` onto a base that moved on: merge the base in, so the history stays as it was.
- Before a push, run `git diff --stat origin/<base>...HEAD` and check it lists only this ticket's files.
- Tests run in the project's Docker image, not on the host. Build it under your own tag so parallel sessions never
  overwrite each other's images.
- Never touch the owner's running services, stacks or devices unless the ticket says so.
- Where the project has `.claude/settings.json`, Claude Code refuses the git and gh commands these rules forbid.

## Definition of done: one pull request

1. The change, small and readable, in the files the ticket names.
2. A unit test for every new behaviour, green in Docker. CI's run is the record: the PR body pastes no output.
3. The documentation in the same PR: the spec for the area, the user-facing manual, and a training or how-to line
   where the project has them. Write for the reader, not the developer.
4. The commit: the first line says what changed in plain words; the body says why; `Closes #N`; a `Note:` line for
   anything the deployer must do.
5. Open the pull request as a **draft** with `gh pr create --draft --base main` (a draft still runs CI), and comment
   the link on the ticket. Push to it as often as needed while you work. Once the tests and the lint are green
   locally, mark it ready **once**, with `gh pr ready`. After that, push again only to fix a CI failure or a review
   comment, and batch the fixes into one push.
6. The PR body: what and why, `Closes #N`, docs touched, any known issue with its ticket.
7. Queue it when it is ready: the owner wants finished pull requests merged. Add the project's merge label
   (for example `queue`) so its merge train tests and merges it; where a project has no train, squash-merge once the
   required checks are green. Never push to main, never enable auto-merge, never merge around the checks with an
   admin bypass. Leave the merge to the owner only when the ticket reserves it or a decision in it.

## Standards every project keeps (murphy360/standards)

- Before a push, run `pre-commit run --all-files`. It is the one command: what passes here passes the lint in CI,
  and a secret is caught before the commit. Install no linter, only `pip install pre-commit && pre-commit install`.
- The rules are in one place, and each finding prints its fix: https://github.com/murphy360/standards#the-rules
- Times are UTC. Secrets never go in the repository, a ticket or a log.
- A test fixture is made up, never a saved response from a real account, and holds no personal data: no real person's
  name, address, email, phone number, birth date, account or record number, location, health, school or money record.
- Prose in docs and tickets: short sentences, one idea per sentence, no em-dashes.

<!-- standards:shared:end -->

## This project

An MCP server for US weather from the National Weather Service (api.weather.gov): forecasts, hourly forecasts,
current conditions, active alerts, and a one-line brief that fits a Meshtastic message. TypeScript, Node 24. No
personal data. The repository is public.

- `src/nws.ts` fetches and parses. Parsers read untyped JSON defensively, so a changed shape returns less, never
  crashes. `src/format.ts` writes the text. `src/tools.ts` registers the tools.
- Every request goes through `src/fetcher.ts`: a timeout, the NWS User-Agent, an in-memory cache with a
  per-call freshness. A forecast may fall back to a stale copy (up to 6 hours) when NWS answers 5xx. Alerts never
  do: they are cached one minute at most. Keep that.
- Each tool returns text and `structuredContent`. The Meshtastic bot (murphy360/meshtastic_mesh_monitor) reads
  the structured data, so a field rename there is a breaking change.
- Two modes. stdio for a local client. HTTP (`MCP_TRANSPORT=http`, the image's default) with the server's own
  single-user OAuth in `src/oauth.ts` (copied from med-reference-mcp; keep them in step). README.md is the manual.
- Tests: `docker build --target test -t weather-mcp-test:<you> .` then
  `docker run --rm -v "$PWD:/src" weather-mcp-test:<you> sh -c "npm run typecheck && npm test"`. They use a
  made-up NWS (`test/fake.ts`). The live check (`npm run live-check`, workflow `live-check`) calls the real one.
- Lint: node-lint (ESLint with `eslint.config.mjs`, Prettier's defaults). `npm run lint` and `npm run format`.
- TypeScript stays on 6.x: typescript-eslint does not support TypeScript 7 yet.
- To deploy on the owner's server from the dontpanic stack: service `weather-mcp`, image
  `ghcr.io/murphy360/weather-mcp:main`, behind Caddy at `https://dontpanic.ddns.net/mcp/weather`. Settings in
  `/docker/weather-mcp/weather.env`, OAuth state in `/docker/weather-mcp/data`. Never in the repository, a ticket
  or a log.
