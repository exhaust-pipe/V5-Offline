V5 Settings Backup Guide

Choose a backup
  V5Config/                 Regular backup.
  before-clean/V5Config/    A copy of config.json saved before a /v5 config clean command removes obsolete settings.
  before-restore/V5Config/  Your original settings saved before running a /v5 config restore command.

Restore in game
  /v5 config restore        Restore config.json from the regular backup.
  /v5 config restore all    Restore all settings from the regular backup.
  /v5 config restore clean  Restore config.json from before-clean.

  Run the command to preview the changes. Append "confirm" to restore your settings.
  For example, run /v5 config restore clean followed by /v5 config restore clean confirm.

Restore offline
  Copy the backup's V5Config folder over the original folder to restore your settings.
