# AryaShrooms LabOS

## Before updating

Pause entries on every device and resolve pending submissions. Stop this add-on, make a Home Assistant backup including its data and options, and download it to separate storage. Preserve the original browser profiles, Home Assistant addresses and Companion App webviews. Browser data is outside the server backup. Allow space for a full copy of the database, its photos and the migration journal.

Check the repository URL first. Home Assistant assigns this repository a separate add-on identity and data directory. An installation from `mushroom-logbook` retains its own records. Keep that installation and its backup. Read the migration guide before transferring any data or importing browser entries. Only update in place when staying with the same repository and slug. Start the add-on and check for **LabOS schema 5 ready** in its logs. An unknown schema or failed integrity check stops startup. Preserve the files and diagnose a copy. Never force a schema reset.

## First use

1. In Settings → Laboratory choose the operator for this device, the local time zone, and room names. Asia/Kolkata is the default. Displayed readings use °C and recorded weights use grams. Native date editors may follow the device locale.
2. In Settings → Data and backup → Import browser data, download the originals, preview the records and confirm only verified selections. Repeat in each original profile. Unfinished worksheets stay as drafts. Check the submission queue and old labels before clearing any browser storage.
3. In Settings → Sensors, choose Home Assistant entities or enter IDs manually. Check units, rooms and any optional display limits. The original add-on options seed initial mappings. Saved lab settings take precedence. The web app never needs the Supervisor token.
4. Use the batch timeline or Quick log. For a temporary outage, leave the loaded page open. Review Activities → Drafts & queue after reconnecting. Access to the add-on itself requires Home Assistant.
5. In Labels, choose the record and layout. Scan new QR values using a scanner that enters text, or paste them into QR lookup. Old scan links can also be pasted. Choose no margins and actual size on compatible thermal printers. Test one physical label first.

## Cultivation reports

Choose **Analytics → Export all CSV** for all saved activity dates or **Export CSV** for the filtered report. To load a `cultivation-report.csv` file, back up this installation first. Choose **Analytics → Import CSV**, select the file, then **Preview import**. Check the count and sample, confirm within ten minutes and choose **View all activities**. If a transfer is interrupted, preview the same file again to see what was saved.

Each upload can contain up to 5,000 activities and 16 MiB. Matching activity IDs and Trash records are skipped. Existing IDs with conflicting data block the import. Save a full database backup to protect photos, settings, printed QR tokens and complete history. [CSV format and recovery limits](https://github.com/aman0069/aryashrooms-labos/blob/main/docs/CSV.md)

## Backup and restore

Use Settings → Data and backup → Backup and restore. Download verified snapshots to protected storage. They include in-database photographs, records, audit history and shared settings. Keep Home Assistant backups for configuration and external files. The application does not automatically discard snapshots.

Resolve any pending submissions and stop edits across all devices before restoring. Preview the server-managed backup, check overlapping IDs and confirm replacement within ten minutes. Restoring replaces the database contents and creates a recovery copy. Reload all clients and verify totals, labels and photos. For a version rollback, stop the add-on, retain the newer installation separately and restore the matching **pre-upgrade** Home Assistant backup with its old code and database. Do not open the new database with the old startup script.

[Detailed migration instructions](https://github.com/aman0069/aryashrooms-labos/blob/main/docs/DATA_MIGRATION.md) · [Browser data recovery](https://github.com/aman0069/aryashrooms-labos/blob/main/docs/BROWSER_DATA.md)
