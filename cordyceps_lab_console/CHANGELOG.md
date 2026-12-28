# 2.1.0 · Cultivation reports

Use **Analytics → Export all CSV** to download a complete report or **Export CSV** to apply current filters. Choose **Import CSV** to preview a report, review duplicates and confirm the new entries. Back up the destination first. Photos, original QR tokens and previous edit history require a full backup. No schema change is needed.

# 2.0.0 · AryaShrooms LabOS

**Before updating**, finish pending submissions on each device. Stop the add-on, take a Home Assistant backup including its data and options and keep a protected copy off the device. Retain all original browser profiles. A different repository URL creates a separate installation. Keep the original add-on and its data until migration has been verified.

- The Logbook and F43 screens now share one workspace with Quick log, searchable batch timelines, photographs, room readings, analytics and label printing.
- SQLite upgrades in place after verifying a pre-upgrade snapshot. Corrections now keep a history. Deleted activities can be restored from Trash.
- Drafts and interrupted submissions are held on the device. In each original browser or Companion App webview, use Settings → Data and backup → Import browser data to review and confirm eligible entries.

Check the startup log for `LabOS schema 5 ready.` Verify prior records and printed labels. To roll back, preserve the v2 data separately and restore the previous release with its matching pre-upgrade backup. See the Documentation tab for recovery instructions.
