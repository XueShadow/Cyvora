# Cyvora

Cyvora is a Flutter app for scam analysis and family security. Supabase
provides authentication, PostgreSQL, Row-Level Security (RLS), and Edge
Functions. A separate Laravel application provides the Super Admin panel.

## Repository layout

- [`flutter/`](flutter/) - Flutter client, app setup, and release guidance.
- [`supabase/`](supabase/) - Database migrations, Edge Functions, worker, and
  backend test suites.
- [`laravel/`](laravel/) - Server-rendered Super Admin panel.
- [`docs/`](docs/) - Architecture, security, testing, and deployment reports.

See the [architecture map](docs/CYVORA_ARCHITECTURE.md) for component
responsibilities and trust boundaries.

## Run the Flutter app

Install the Flutter stable toolchain used by CI (3.47.9), then run from the
repository root:

```powershell
Set-Location flutter
flutter pub get --enforce-lockfile
flutter run
```

The app uses the configured Supabase project URL and publishable key by
default. Follow the [Flutter setup guide](flutter/README.md) to configure local
development and backend features.

## Validate changes

Run Flutter checks from `flutter/`:

```powershell
flutter pub get --enforce-lockfile
flutter analyze --fatal-infos
flutter test --no-pub
flutter build apk --debug --no-pub
flutter build web --no-pub
```

Run the Supabase Node tests from the repository root:

```powershell
$testFiles = Get-ChildItem .\supabase\tests\*.test.mjs |
  ForEach-Object { $_.FullName }
node --experimental-strip-types --test $testFiles
```

The SQL tests use pgTAP. Run them only against a disposable local Supabase
stack with Docker and the Supabase CLI installed:

```powershell
npx supabase start
npx supabase test db
npx supabase stop
```

Never use production credentials or production databases for automated tests.
See the [Supabase guide](supabase/README.md) and
[local setup instructions](docs/SUPABASE_LOCAL_SETUP.md).

## Latest local verification

Verified on 2026-12-02:

| Check | Result |
| --- | --- |
| Flutter tests | 91 passed |
| Flutter analysis | Passed; no issues reported |
| Supabase Node tests | 117 passed |
| Clean local migration replay | 34 migrations applied |
| pgTAP suites | 70 assertions passed |
| Local RLS catalog check | RLS enabled on all 110 public tables |

These are local results, not evidence that migrations or functions are
deployed to a hosted Supabase project. Live provider behavior, production
configuration, and physical-device compatibility are not established by these
checks. Review the [test results](docs/CYVORA_TEST_RESULTS.md),
[deployment status](docs/DEPLOYMENT_STATUS.md), and
[production readiness report](docs/CYVORA_PRODUCTION_READINESS.md) before
release.

## CI and releases

GitHub Actions runs Flutter dependency validation, analysis, tests, Android
debug and Web builds, and the Supabase Node test suite on pushes. See the
[CI workflow](.github/workflows/ci.yml). Android release builds require the
protected signing and publishing environments and owner review; details are
in the [release security guide](docs/RELEASE_SECURITY_GUIDE.md). CI does not
deploy Supabase migrations or Edge Functions.

For backend setup, security boundaries, and migration deployment precautions,
read the [Supabase backend guide](supabase/README.md). For the administrator
panel, see the [Laravel guide](laravel/README.md).
