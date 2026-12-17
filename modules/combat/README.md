# Combat 里的 Slayer 模块

在 `/v5` 的 Combat 分类里分别配置模块，用对应的 `Toggle Auto … Slayer` 快捷键启停。一次只能运行一个 Slayer。启动时会检查电话和近战武器，按屏幕提示可在倒计时内取消。

| 模块                 | 可选等级 | 刷怪地点                                                            |
| -------------------- | -------- | ------------------------------------------------------------------- |
| Auto Zombie Slayer   | I–V      | Crypts，V 级沿用 Atoned Horror 避险逻辑                             |
| Auto Wolf Slayer     | I–IV     | Ruins                                                               |
| Auto Enderman Slayer | IV       | 默认 Void Sepulture，也可选 Zealot Bruiser Hideout 或 Dragon's Nest |

首次升级会把原 `Auto Slayer` 的通用设置带入尚未配置的新模块。旧快捷键只分配给上次选中的 Zombie 或 Wolf。之后各模块单独保存设置。Hub 人数和区域人数限制只用于 Zombie 和 Wolf。

## 开始前

- 在 `Slayer Phone` 选择背包里的 Maddox Batphone 或已添加 Maddox 联系人的 Abiphone。`Slayer Weapon Slot` 填快捷栏中近战武器的位置，范围为 1–8。
- 确保已解锁相应任务和区域，有足够的任务费用，并能看到英文的 Slayer 计分板和 Boss 名牌。模块会自动领取奖励和续接任务。**如果已有其他种类或等级的任务，会按原有流程取消并重接。**
- 战斗沿用 Combat Bot 的点击速度、视线与目标黑名单。路径沿用 Pathfinding 设置。只勾选已解锁的传送点。末地没有可用的直达点时，会尝试 `/warp end` 后寻路。
- 公共服务器可能禁止自动操作。请先确认所在环境允许使用宏。

## Voidgloom Seraph IV

在 `Farm Area` 选好地点并把要用的装备放进快捷栏。末影人模块临时从背包换入电话时，会在接完任务后把被换走的装备放回原槽。交换期间请勿移动物品。独立的 `Voidgloom Helper` 在 Slayer 运行期间暂停操作。

刷怪优先处理区域内的 Voidling Devotee、Voidling Radical、Voidcrazed Maniac 和匹配的 Special Zealot。进入 Boss 阶段后，连续两次确认归属名牌对应自己的末影人，才开始攻击。浮窗显示当前阶段、剩余 Hits 或信标倒计时，以及从名牌读到的血量。

| 选项                   | 默认 | 生效条件与行为                                                                            |
| ---------------------- | ---- | ----------------------------------------------------------------------------------------- |
| Bow Hitshield          | 开   | 用 Terminator 或 Juju Shortbow 破盾。缺弓、距离过近、看不到目标或持续射击无进展时改用近战 |
| Auto Soulcry           | 开   | 检查快捷栏中的 Katana 是否就绪，优先使用指定近战槽                                        |
| Auto Deployable        | 开   | 在 Boss 附近使用 Power Orb 或 Flare                                                       |
| Auto Healing           | 开   | 低于 85% 血量时尝试治疗杖，低于 45% 时优先 Zombie Sword，危急时短暂拉开距离               |
| Summon on Hitshield    | 关   | 每轮护盾尝试一次 Reaper Scythe、Summoning Ring 或 Necromancer Sword，需预先选好灵魂       |
| Damage Buffs           | 关   | 近战输出时，血量和法力允许才使用 Weird Tuba 或 Fire Veil Wand                             |
| Final Destination      | 关   | 在近战范围内潜行以触发套装效果                                                            |
| Etherwarp on Hitshield | 关   | 持短弓破盾且 Boss 太近时，寻找有视线的安全落点拉开距离                                    |
| Etherwarp to Glyph     | 关   | 对远处的信标优先尝试瞬移，失败或超时后走路                                                |

两项瞬移都需要带 Etherwarp 的 AOTV 或 AOTE。关闭瞬移仍会处理 Yang Glyph。信标落地后会优先接近它，使用原生寻路绕过障碍。辐射阶段依据守卫者光束的方向、转速、延迟和跳跃提升决定起跳时机。出现 Nukekubi 头颅时会依次注视已经停止移动且视线可达的目标。具体时机取决于服务器名牌、实体和方块更新。

## 扩展其他 Slayer

1. 在 `modules/combat/` 增加一个模块文件并在 [modules/loader.js](../loader.js) 导入。Hub 区域可参照 [WolfSlayer.js](WolfSlayer.js) 配置 `HubSlayerMacro`。其他岛屿可以继承 [SlayerMacro](../../utils/slayer/SlayerMacro.js)，指定任务名、等级范围、刷怪目标、区域边界和传送方式。
2. 通用层处理接取、奖励、电话、赶路、死亡恢复、超时重试、目标切换和停机清理。新区域可覆盖 `onIsland()`、`warpCommand()` 或 `checkPopulation()`。坐标采用 V5 寻路的脚下支撑方块坐标。
3. 常规 Boss 使用 [GenericSlayerBoss](../../utils/slayer/GenericSlayerBoss.js)。特殊等级通过 `bossModules` 指定实现，参照 [ZombieSlayer.js](ZombieSlayer.js) 或 [EndermanSlayer.js](EndermanSlayer.js)。`tickTarget` 返回 `false` 时交回 Combat Bot 追击和攻击。自行换装的实现需设置 `controlsWeapon`，并在 `pause()` 和 `stop()` 清理按键、旋转与寻路。

T4 战斗机制参考 [tiger3123/AutoVoidgloom-Hypixel-Skyblock](https://github.com/tiger3123/AutoVoidgloom-Hypixel-Skyblock)，按 V5 的 Combat Bot、Pathfinder、FastEtherwarp 和 Rotations 接口实现。[上游 MIT 许可](slayer/AutoVoidgloom.LICENSE) 随包保留。
