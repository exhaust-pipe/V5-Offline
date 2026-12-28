V5 Settings Backup Guide

Choose a backup
  V5Config/                 Regular backups.
  before-clean/V5Config/    A copy of config.json saved before /v5 config clean or /v5 config clean all removes obsolete settings.
  before-restore/V5Config/  Original files saved before any /v5 config restore command replaces them. Restore these files offline.

Restore in game
  /v5 config restore        Restore config.json from the regular backup.
  /v5 config restore all    Restore all regular backup files that differ from your current settings.
  /v5 config restore clean  Restore config.json as it was before cleanup.

  Run a command above to preview the changes. To proceed, run it again within 60 seconds with "confirm" at the end.
  For example, run /v5 config restore clean followed by /v5 config restore clean confirm.

Restore offline
  Quit the game. Copy the backup's V5Config folder into config/ChatTriggers/modules/, merge the folders and overwrite matching files.
