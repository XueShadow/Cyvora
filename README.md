# Cyvora

Cyvora provides a Supabase backend and a separate Laravel Super Admin panel.
The Flutter regular-user client was removed on 2026-12-03; this repository no
longer includes a user-facing app.

## Repository layout

- [`supabase/`](supabase/) - Database migrations, Edge Functions, worker, and
  backend test suites.
- [`laravel/`](laravel/) - Server-rendered Super Admin panel.
- [`docs/`](docs/) - Architecture, security, testing, and deployment reports.
- [Backend environment variables](docs/CYVORA_ENVIRONMENT_VARIABLES.md) -
  server-side configuration names and secret-handling rules.

Some reports retain pre-removal Flutter details as historical records.

## Run backend tests

```powershell
$testFiles = Get-ChildItem .\supabase\tests\*.test.mjs |
  ForEach-Object { $_.FullName }
node --experimental-strip-types --test $testFiles
node --check .\supabase\worker\background-worker.mjs

Push-Location .\laravel
php artisan test
Pop-Location
```

The SQL tests use pgTAP. Run them only against a disposable local Supabase
stack with Docker and the Supabase CLI installed. `db reset` destroys and
recreates the local database; never run it against a hosted project:

```powershell
npx supabase start
npx supabase db reset
npx supabase test db
npx supabase stop
```

Never use production credentials or production databases for automated tests.
See the [Supabase guide](supabase/README.md) and
[local setup instructions](docs/SUPABASE_LOCAL_SETUP.md).

These are local checks, not evidence that migrations or functions are
deployed to a hosted Supabase project. Review the
[backend test results](docs/CYVORA_BACKEND_TEST_RESULTS.md),
[deployment status](docs/DEPLOYMENT_STATUS.md), and
[production readiness report](docs/CYVORA_PRODUCTION_READINESS.md) before
release.

## CI and releases

GitHub Actions runs the Supabase Node tests and worker syntax check, Deno
type-checking for all three Edge Functions, Laravel tests, and local Supabase
migration replay plus pgTAP on pushes. See the
[CI workflow](.github/workflows/ci.yml). The latest successful run for
`6488c28` passed the original three jobs
([run 47030811212](https://github.com/XueShadow/Cyvora/actions/runs/47030811212));
the Deno job has been added since that run and is not CI-verified yet. CI does
not deploy Supabase migrations or Edge Functions.

For backend setup, security boundaries, and migration deployment precautions,
read the [Supabase backend guide](supabase/README.md). For the administrator
panel, see the [Laravel guide](laravel/README.md).
