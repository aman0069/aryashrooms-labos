# Repository guidelines

Work from `cordyceps_lab_console/` for application commands. The repository root contains the Home Assistant repository manifest, release notes, project documentation and the tag-driven release workflow. React and TypeScript code is under `src/`. Express routes and validation are under `server/`. Prisma defines the SQLite models, with upgrade scripts under `prisma/migrations/`.

Use Node 22.13 or newer. Run `npm ci`, `npm run prisma:generate` and `npm run build`. Use `npm run db:migrate` with a disposable development database. See [README](README.md) for local setup and [data migration](docs/DATA_MIGRATION.md) for recovery constraints.

Run `npm run test:activities`, `npm run test:storage`, `npm run test:api`, `npm run test:reports` and `npm run test:queue`. Run `npm run test:visual` for layout changes. The browser tests use Chromium and the built application. Keep generated bundles, browser captures outside the documentation set, credentials, local data and dependencies out of commits.

Keep the add-on slug, relative Ingress paths, existing record IDs and label tokens stable. Use concise imperative commit subjects and describe migration impact in pull requests.
