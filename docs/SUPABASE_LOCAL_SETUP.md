# Cyvora Supabase Local Setup

## Historical environment observation — 2026-11-17

Docker Desktop 4.90.0, Engine 29.7.2, Compose 5.5.1, and Ubuntu WSL 2 Docker
integration were verified on this date. Supabase CLI 3.1.0 ran through
`npx.cmd`; it was not globally installed. The CLI status check failed because
the database container was absent at that time. These observations do not
describe the current machine state.

At that time, the configured project ID matched three retained Docker volumes
and a Supabase network. **Do not run `supabase db reset` from the repository's
`supabase` directory**: resetting it may overwrite local database contents.
The Docker host also had less than 1 GB free memory during those diagnostics.
See [the historical environment audit](./DOCKER_ENVIRONMENT_AUDIT.md).

## Prerequisites

- Docker Desktop with the WSL 2 engine running.
- Working Docker Compose plugin.
- Node.js and the `npx.cmd` shim.
- Enough free host memory to run the full Supabase service set.
- A disposable local project ID, not a linked hosted/production target.

The repository's `.temp` state is not copied into the isolated work directory.
The CLI version recorded locally is 3.1.0; CLI 3.2.0 was advertised as
available but was not validated for this project.

## Safe isolated workflow

The following PowerShell commands make a temporary Supabase work directory
containing only config, migrations, SQL/Node tests, and functions. Before
starting, edit `config.toml` **in that copy only** and change `project_id` to a
unique value that has never been used on this Docker host.

```powershell
# Run from the repository root.
$testRoot = Join-Path $env:TEMP ("cyvora-supabase-test-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $testRoot | Out-Null
Copy-Item .\supabase\config.toml $testRoot
Copy-Item .\supabase\migrations, .\supabase\tests, .\supabase\functions -Destination $testRoot -Recurse

# Manually edit only:
#   $testRoot\config.toml
# Change project_id to a unique disposable ID. Do not copy .temp, .branches,
# .env files, or any production credentials.
Set-Location $testRoot
npx.cmd --yes supabase@3.1.0 start
npx.cmd --yes supabase@3.1.0 status
npx.cmd --yes supabase@3.1.0 db reset
npx.cmd --yes supabase@3.1.0 test db
npx.cmd --yes supabase@3.1.0 stop
```

`db reset` is destructive to the selected **local** database. Run it only
after confirming the current directory is the isolated copy and its project
ID is unique. Never add `--linked`, and never run against production.
`supabase status` can print local API keys; redact them before sharing output.
Stopping the stack does not authorize deleting Docker volumes. Preserve them
unless the owner explicitly approves targeted cleanup.

## Current database validation

- There are 38 ordered migrations in the current repository.
- The migrations require `pg_cron` for retention cleanup.
- The SQL tests are pgTAP suites in `supabase/tests/`; fixtures are wrapped in
  transactions and rolled back.
- On the latest isolated local run, all migrations replayed and 163 pgTAP
  assertions passed. The current CI run also replays migrations and runs pgTAP.
- See the [current test results](./CYVORA_BACKEND_TEST_RESULTS.md) for precise
  scope and the limitations of local/CI evidence. Neither verifies a hosted
  project.

After database tests, run the backend application tests from the repository
root:

```powershell
node --experimental-strip-types --test .\supabase\tests\*.test.mjs
node --check .\supabase\worker\background-worker.mjs
Push-Location .\laravel
php artisan test
Pop-Location
```

The latest recorded results are 127 Node tests and 30 Laravel tests (135
assertions); CI has passed the Node/worker, Laravel, and database jobs. These
results are not live hosted verification.
