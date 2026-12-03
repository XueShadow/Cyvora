# Cyvora Deployment Status

## Repository deployment automation

- **Continuous integration:** `.github/workflows/ci.yml`
  - Supabase Node tests and worker syntax.
  - Laravel Composer install and PHPUnit.
  - Disposable local Supabase startup, migration replay, pgTAP, and teardown.
  - Latest `main` run 47021479211 passed all three jobs.
- **Android releases:** Not applicable; the Flutter client and Android release
  workflow were removed from this repository.
- **Supabase migrations/functions:** no production or staging deployment workflow.
- **Web hosting:** no hosting provider or deployment workflow is configured.
- **Ollama:** intentionally excluded from provider routing.

## Deployment rules

Do not deploy Supabase migrations or Edge Functions automatically. Review,
apply, and record migrations in isolated staging first.

No production Supabase migration, Edge Function deployment, GitHub Pages
deployment, web-host deployment, Play publishing, or live Ollama deployment
was performed in this environment.
