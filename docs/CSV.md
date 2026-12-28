# Cultivation report CSV

## Export

In **Analytics**, choose **Export all CSV** for all dates and all active activity records, including records from archived batches. This option ignores the current filters. To export a selection, choose the report type and filters, check the matching count and use **Export CSV** next to that report. The file includes every matching page. Trash is excluded. An empty workspace can still download the header row.

The download is named `cultivation-report.csv`. Keep a copy of the original file. A spreadsheet editor can change timestamps, numbers, quoting and JSON values. The report can contain operator names, notes and sensor metadata. Store it privately.

[View the export controls in Analytics](screenshots/csv-analytics.png)

## Import

1. Back up the destination database in **Settings → Data and backup**. Check that the correct installation is open and resolve any pending submissions.
2. Open **Analytics → Import CSV**, choose the file and select **Preview import**. The same tool is available under Tools and Settings. Preview reads the file and checks the database without saving records.
3. Check the counts and the sample of up to five new entries. The preview uses the configured time zone. Check the original CSV for the full list. If the preview identifies a conflict, resolve it in the source or verify the matching saved record. Keep IDs unchanged.
4. Select **Confirm import** within ten minutes. All new activities are saved together. A failed validation or database conflict rolls back the entire change. If the connection drops after confirmation, preview the same file again before retrying.
5. Choose **View all activities** to include historical dates. Compare the activity count, batch totals and sensor history with the source. An export of the same records can be used for comparison.

A second import skips identical activity IDs and records already in Trash. An active ID with different data stops the import. Different IDs can describe the same event, so do not assign new IDs to work around a conflict. Each imported activity keeps its original operator. A separate audit event identifies the importing operator when configured.

![Import preview with three synthetic activities](screenshots/csv-preview.png)

## Format and limits

Use the 22 headers from a LabOS or compatible Mushroom Logbook export. The order below is the export order. The importer also accepts reordered columns by name. Keep the header row, even for blank optional fields.

| Columns | Contents |
|---|---|
| 1–3 | Activity ID, Activity timestamp (UTC), Process |
| 4–8 | Batch ID, Batch code, Batch strain, Jar code, Flask code |
| 9–12 | Operator, Jar count, Fresh yield (g), Dry yield (g) |
| 13–16 | Description, Notes, Activity details (JSON), Sensor snapshots (JSON) |
| 17–22 | Drying method, Quality observation, Affected jar count, Contamination type, Disposition, Record saved at (UTC) |

Files are comma-delimited UTF-8 with optional BOM. The exporter uses double quotes, doubled internal quotes, CRLF line endings and a protective apostrophe for spreadsheet formulas. Embedded commas and newlines in quoted cells are supported. Times are ISO 8601 with an explicit offset or Z, up to millisecond precision. A blank save time means the event and save times coincide. Missing measurements remain blank. A zero is a recorded measurement. Duplicate values in the measurement columns and JSON must agree.

Each import accepts up to 5,000 activities and 16 MiB, with a parser record limit of 512 KiB. A proxy may enforce a smaller limit. For larger histories, export shorter ranges and import the earliest dates first. Use a complete database backup when full state matters.

## What the file can recover

- Activities, batch IDs and codes, recorded counts, named jar references, matching inventory flask links and historical sensor snapshots are carried across. No live sensor request is made during import.
- A new batch uses its earliest included event for the creation date. The app counts recorded loads once and links only explicitly named jars. A missing flask must match the standard inventory or an existing saved code. A new jar reference must use its original batch code and a numbered suffix such as `-J001`.
- A filtered file may omit a load or supporting record. Include those rows if a dependency or total check fails. Imported counts cannot identify every individual jar. New batches and named jars receive new QR tokens. Preserve the original database to retain old physical QR labels and full jar-to-load assignments.
- Photographs, prior edit history, Trash, original QR tokens, archive flags, reminders, settings, draft entries and pending submissions are outside the 22-column format. For complete recovery, follow the [database and Home Assistant backup guide](DATA_MIGRATION.md). Avoid importing a CSV and later replacing the same database with an older snapshot without first reconciling new entries.
