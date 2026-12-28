V5 设置备份说明

选择备份
  V5Config/                 普通备份。
  before-clean/V5Config/    使用 /v5 config clean 或 /v5 config clean all 清理弃用设置前备份的 config.json。
  before-restore/V5Config/  使用 /v5 config restore 系列命令恢复设置前保存的原文件，仅可离线恢复。

游戏中恢复
  /v5 config restore        从普通备份恢复 config.json。
  /v5 config restore all    从普通备份恢复所有与当前设置不同的文件。
  /v5 config restore clean  恢复清理前的 config.json。

  先运行对应命令预览。确认无误后，在原命令末尾加上 confirm，并在 60 秒内再次运行。
  例如，先运行 /v5 config restore clean，再运行 /v5 config restore clean confirm。

离线恢复
  完全退出游戏后，将备份中的 V5Config 文件夹复制到 config/ChatTriggers/modules/，合并文件夹并覆盖同名文件即可。
