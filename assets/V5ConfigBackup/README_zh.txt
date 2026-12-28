V5 设置备份说明

选择备份
  V5Config/                 普通备份。
  before-clean/V5Config/    使用 /v5 config clean 系列命令清理弃用设置前，备份的 config.json。
  before-restore/V5Config/  使用 /v5 config restore 系列命令从备份恢复设置前，备份的原设置。

游戏中恢复
  /v5 config restore        从普通备份恢复 config.json。
  /v5 config restore all    从普通备份恢复所有设置。
  /v5 config restore clean  从before-clean恢复 config.json。

  先运行对应命令预览。在原命令末尾加上 confirm 确认恢复。
  例如，先运行 /v5 config restore clean，再运行 /v5 config restore clean confirm。

离线恢复
  选择备份的V5Config文件夹，覆盖原文件夹即可恢复
