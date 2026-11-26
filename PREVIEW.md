# Isolated preview runtime

This is a **local, synthetic/owner-test, loopback-only test harness**. It is not
a deployment, not production authorization, and it never reads the original
checkout, its databases, or its `.env` files.

## Start / stop / reset

```bash
pnpm preview:dev                  # reuse the owned store, or initialize it once
pnpm preview:dev -- --reset-data  # explicit destructive reset of the owned test store only
pnpm preview:stop                 # stop only the recorded owned container/processes
```

`pnpm preview:dev` runs in the foreground. `Ctrl+C` is the normal stop path;
`preview:stop` is the recovery path if the launcher was killed abruptly.

## Current supervised instance

The private preview is now a transient systemd **user** service, independent of
the chat shell. Its logs are in the journal rather than `/tmp`.

```bash
export XDG_RUNTIME_DIR=/run/user/1000
export DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus
systemctl --user status websheet-session-preview.service
systemctl --user restart websheet-session-preview.service
systemctl --user stop websheet-session-preview.service
journalctl --user -u websheet-session-preview.service -n 50 --no-pager
```

While this service is active, use the service controls above, not a second
`pnpm preview:dev` or `pnpm preview:stop`: the supervisor restarts failures.
Restart retains the owned store, character IDs, notes, key file and AI ledger.

If the transient unit has been removed after stopping it, recreate it with:

```bash
systemd-run --user --unit=websheet-session-preview \
  --description='Websheet private preview (loopback only)' \
  --working-directory=/home/oger/AI/Projects/websheet-session-workspace \
  --property=Restart=on-failure --property=RestartSec=5s --collect \
  /bin/sh -c '/usr/bin/pnpm preview:stop && exec /usr/bin/pnpm preview:dev'
```

This is temporary local supervision, not a deployment or boot-enabled service.
User lingering remains unchanged; ending the user manager or rebooting can
remove the transient unit. Recreate it as above if that happens. No live
application or global account configuration is changed.

A second `preview:dev` while the preview is active **fails without stopping or
rewriting anything**. Stop a manual foreground instance with `preview:stop`;
stop the supervised instance with `systemctl --user stop` as above.

`--reset-data` removes only `.preview/pb_data`, `.preview/store.json`, and
`.preview/fixtures.json`. It refuses while an owned preview is active. It never
touches `.preview-ai/` (AI budget ledger) or `.env.ai` (server-only provider
key). Only test data is destructive here; the budget is never reset by the
launcher.

The legacy `pnpm dev` remains unchanged (it still expects the old PocketBase
setup). Use `preview:dev` for preview work.

## Ports and origins

| Component | Loopback URL | Notes |
|---|---|---|
| Vite preview browser | `http://127.0.0.1:4178` | Same-origin proxy **only** to the BFF |
| Node preview BFF | `http://127.0.0.1:4179` | Fixed PocketBase target, no caller-supplied URL |
| PocketBase (preview copy) | `http://127.0.0.1:8098` | Internal only; no admin route is proxied |

If the UI is on a remote machine, forward `4178` only. Do not expose the BFF or
PocketBase ports.

## Owned store and restart behavior

1. On first launch, the launcher initializes the store from the worktree's
   **Git HEAD** `pb_data/data.db` (`git show HEAD:pb_data/data.db`), never the
   original checkout's dirty database. It scrubs characters, users,
   superusers, external auth/origin/MFA/OTP rows, then vacuums before the first
   serve.
2. It writes `.preview/store.json` with marker version, the real worktree root,
   the locally pinned PocketBase image ID, Git HEAD, and creation time.
3. Later launches reuse the store by default. They do not reseed, clear notes,
   or change character IDs. Restarts of the launcher/BFF retain owner test
   characters, notes, imports, and manual fields.
4. The marker's image ID is reused on restart; the current `latest` tag is not
   consulted. A missing pinned image fails closed; the launcher never pulls.
5. The BFF authorizes **every character in the owned store**, not just the
   original seed IDs. Characters created through the preview or imported into
   the store remain reachable after restart.
6. An empty owned store still starts. It authorizes zero characters, lists
   nothing, denies unknown IDs, and still permits a blank character create.
   An empty allowlist never means allow-all.
7. An unmarked non-empty store, a marker for another worktree root, or a
   symlink-escaped store is rejected without deletion. Explicit
   `--reset-data` is the only path that removes a task-owned store.

On every launch (fresh or reused), before PocketBase starts, the launcher raises
**only** the `characters.notes` text-field `max` to `1000000` when the stored cap
is lower. A larger explicit cap is preserved; character rows and every other
collection field are left unchanged. Unmarked, foreign, symlinked, or
unsupported stores are refused without rewriting them.

The `.preview/` store is Git-ignored. `.preview/state.json` records only the
current owned launcher instance (container name, image ID, root, ports, process
IDs plus Linux process start times). Stop uses the exact root, container
labels, `websheet-preview-*` name, and recorded process identities; stale PID
state never authorizes killing an unrelated process.

## Fixtures (fresh store only)

All fixture titles contain `TESTCOPY`. No live character IDs or live character
content are used. A reused owner store is never reseeded.

- **Ping Bo (TESTCOPY)** — Monk 6 / Warrior of Shadow, test passphrase
  `preview`, HP **42/63**, temp HP **5**, Focus **6**. Fictional plain-name
  Markdown notes and aliases (`Mira Voss`, `Lantern Vault`, `Tidesong Bell`,
  etc.) demonstrate automatic links while `TESTCOPY` titles remain visible.
  The 2024 Monk 6 unarmed example is **1d8+3**.
- **Aster Vex (TESTCOPY)** — Wizard 3 (Evoker) / Cleric 2 (Life Domain), a
  caster/multiclass fixture for later MC/spellcasting UI work.

The test passphrase is explicitly non-secret. There are no admin credentials.

## Preview boundary

- Fixed collection read allowlist (spells, items, classes, subclasses, class
  features, races, backgrounds, feats, conditions, and the other wiki
  collections the UI reads).
- Character reads/creation/updates only. Updates require an authorized store
  character ID (or an ID created through this BFF) and a current `If-Match`
  fingerprint.
- Missing/stale fingerprints return **428** / **409** with the current ETag;
  local edits stay in the tab and are never blindly refreshed or overwritten.
- Character updates are serialized per record in the BFF; the browser also
  serializes same-tab writes.
- Host and Origin are checked against the exact preview origins. Cross-site
  requests, non-loopback backends, PocketBase admin routes, and backend
  redirects fail closed.
- The per-launch capability is delivered in private dev HTML metadata and
  bootstraps an `HttpOnly; SameSite=Strict` cookie through `POST
  /api/preview/bootstrap`. It is never placed in a URL, JSON API response, or log.
- In preview mode the PocketBase SDK uses the same-origin base `/`, so requests
  from `/character/:id` still reach `/api/...`. Production keeps its existing
  `VITE_PB_URL` behavior; preview has no production fallback.
- AI is disabled by default. Without a server-only key, `GET
  /api/preview/ai/status` returns `not_configured`, extraction returns `503
  ai_not_configured`, and no ledger or outbound work exists. If the
  worktree-only, Git-ignored `.env.ai` contains
  `WEBSHEET_DEEPINFRA_API_KEY`, the BFF can run saved-chunk extraction jobs
  against the fixed DeepInfra endpoint/model; see `docs/preview-ai.md` for the
  consent, budget, job, acceptance, and recovery contract. The key and ledger
  survive preview stop/start/reset.

## Checks

```bash
pnpm preview:check        # mock PocketBase, no Docker required
pnpm verify:preview-store # owned-store lifecycle/reset/identity checks (temp roots)
pnpm verify:ai            # local fake provider; no key, no real provider traffic
pnpm verify:all           # complete regression set
pnpm build                # typecheck + production build
```

`preview:check` covers endpoint/admin refusal, unauthorized Origin, bootstrap
capability/session, stale/missing `If-Match`, fixture create/read/update, created-ID
registration, concurrent writes, redirect refusal, empty-allowlist blank
creation, and the disabled-by-default AI boundary.

`verify:preview-store` covers initialize-once, reuse without touching data,
unmarked/foreign/symlink rejection, explicit reset vs active refusal, pinned
image selection, empty metadata/config, process birth identity, container
ownership labels, fake key/ledger preservation in temp roots only, and the
notes capacity adjustment (default/small fixed, repeat no-op with a stable hash,
larger cap preserved, records/metadata unchanged, invalid states refused).

## Current runtime

Open `http://127.0.0.1:4178`. Current owned process identities are tracked in
`.preview/state.json`; use `pnpm preview:stop`, not historical PIDs from unit
logs. Final verification and the accepted gate are in `docs/preview-final-qa.md`
and `docs/preview-gate.md`; `docs/preview-ledger.md` retains the per-unit history.

## Known limits / risks

- This is local preview security, not production authentication. There is no
  multi-user isolation. PocketBase `8098` is loopback-only but directly
  reachable by local processes; its store is scrubbed/synthetic and the BFF is
  the intended boundary, not a network sandbox.
- The BFF is single-process and in-memory; sessions reset when it restarts.
  Restarting the preview does not lose characters/notes, but the browser
  bootstraps a new capability/session.
- `createdAt`/`updatedAt`/PocketBase system fields are stripped from write
  payloads; unknown manual JSON inside fields is preserved by PocketBase.
- Docker must be available with the pinned image already present; the launcher
  deliberately fails rather than pulling.
- The Vite dev server is used for preview, not a production build or nginx.
- No deployment, image publish, commit, or live-data correction is part of this
  harness. AI quality and paid inference are explicitly out of scope; the
  provider contract is docs-derived, not paid-tested.
