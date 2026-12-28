# AryaShrooms LabOS · 2.1.0

AryaShrooms LabOS is a local laboratory logbook for Home Assistant OS. It stores confirmed records in SQLite and uses Home Assistant Ingress for access.

![LabOS Home showing synthetic test data](docs/screenshots/home.png)

## Installation

**Already using Mushroom Logbook?** This is a separate Home Assistant repository. Installing it creates a separate data directory even though the add-on slug is still `cordyceps_lab_console`. Keep the existing installation and back it up before moving any data. Follow the [migration and recovery guide](docs/DATA_MIGRATION.md#moving-from-the-original-repository) before entering records or importing browser data.

For a new installation from a publicly accessible copy of this repository, open the Home Assistant app or add-on store, choose **Repositories**, and add the following URL.

```text
https://github.com/aman0069/aryashrooms-labos
```

If this repository is private, the standard store cannot fetch it anonymously. An administrator can use Home Assistant's local add-on installation method with the `cordyceps_lab_console/` directory. A local installation also has its own identity.

Install **AryaShrooms LabOS**, start it and check the logs for `LabOS schema 5 ready.` Open the Ingress panel and configure your operator, rooms and sensors in Settings. Each installation uses its own `/data/lab.db` with no public port mapping.

## Cultivation reports

Open **Analytics** to download `cultivation-report.csv`. **Export all CSV** includes all dates. **Export CSV** follows the current filters. To load an existing report, choose **Import CSV → Preview import → Confirm import**. The importer skips matching activity IDs and preserves recorded timestamps and historical sensor readings. See the [CSV guide](docs/CSV.md) for limits and the records a full backup covers.

## Daily use

- **Home** shows open reminders, attention items, four operational totals, recent activities and measured room conditions.
- **Quick log** records activities, registered references and photographs. Open a batch first to carry its ID into the form. The queue on each device keeps drafts and retries interrupted submissions.
- **Batches** links timelines, photos, individual jar records and correction history. **Activities** supports search, corrections and recoverable Trash.
- **Environment** distinguishes configured readings, missing values, stale data and derived room metrics. **Analytics** provides filters, interactive breakdowns, full CSV and JSON exports and print-to-PDF reports.
- **Equipment** includes the flask inventory. **Labels** manages QR lookup and 58 mm or sheet printing. **Tools** contains reference calculators, migration, exports and diagnostics.

See the [add-on guide](cordyceps_lab_console/DOCS.md), [release notes](CHANGELOG.md), [visual review](docs/QA.md), [performance results](docs/PERFORMANCE.md) and [known limitations](docs/ARCHITECTURE.md#limits).

## Development

Work from `cordyceps_lab_console/`. Use Node 22.13 or newer with built-in SQLite, npm and OpenSSL. Run these commands in a development checkout with a new local database.

```sh
cd cordyceps_lab_console
npm ci
npm run prisma:generate
npm run build
export DATABASE_URL="file:$PWD/prisma/dev.db"
npm run db:migrate
npm run server
```

For local development use an isolated, trusted network. The server serves the production build and API on port 3001. Run `npm run dev` in a second terminal for Vite on 8099. Neither development port should be published externally. Never point development or test processes at the installed database.

```sh
npm run test:activities
npm run test:storage
npm run test:api
npm run test:reports
npm run test:import
npm run test:queue
npm run test:visual
npm run benchmark
```

The browser tests use a built bundle and a local Chromium executable. Set `CHROMIUM_PATH` if it is outside `/usr/bin/chromium`. Set `LABOS_SCREENSHOTS` to a dedicated output directory to retain the visual run. The benchmark creates a disposable large SQLite file.

## Design and integration

[Audit](docs/REPOSITORY_AUDIT.md) · [Feature matrix](docs/FEATURE_MATRIX.md) · [Architecture](docs/ARCHITECTURE.md) · [API](docs/API.md) · [OpenAPI 3.1](docs/openapi.yaml)
