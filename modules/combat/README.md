# Combat 里的 Slayer 模块

在 `/v5` 的 Combat 分类里分别配置模块，用对应的 `Toggle Auto … Slayer` 快捷键启停。一次只能运行一个 Slayer。启动时会检查近战武器和所选呼叫方式需要的物品，按屏幕提示可在倒计时内取消。

| 模块                 | 可选等级 | 刷怪地点                                                            |
| -------------------- | -------- | ------------------------------------------------------------------- |
| Auto Zombie Slayer   | I–V      | Crypts，V 级可独立配置 TNT 闪避和核爆撤离                           |
| Auto Spider Slayer   | I–V      | 默认 Spider Mound，也可选 Arachne's Burrow 或 Burning Desert        |
| Auto Wolf Slayer     | I–V      | 默认 Ruins，也可选 Moonglade Marsh 的 Restless Cave                 |
| Auto Enderman Slayer | I–IV     | 默认 Void Sepulture，也可选 Zealot Bruiser Hideout 或 Dragon's Nest |

首次升级会把原 `Auto Slayer` 的通用设置带入尚未配置的新模块。旧快捷键只分配给上次选中的 Zombie 或 Wolf。之后各模块单独保存设置。下文的默认值不会覆盖已有选择。

Zombie 和 Wolf 的 `Slayer Hub Player Limit` 和 `Slayer Area Player Limit` 均仅在 Hub 生效。区域人数限制适用于 Crypts 和 Ruins。选择 Moonglade Marsh 时，两项设置都会隐藏，模块不会因人数超限而换厅。

浮窗中的 `Quests Completed` 和 `Quests Failed` 分别统计当前模块完成和失败的 Slayer 任务数。聊天或任务计分板确认完成时，完成数加一。收到 `SLAYER QUEST FAILED!` 时，失败数加一。每个任务只计一次，玩家死亡、脚本超时或主动取消本身都不计数。两个计数随各模块的 `Uptime` 一起暂停，关闭后 5 分钟内重开会继续累计，超过 5 分钟再开启则从零开始。

## 开始前

- 在 `Slayer Phone` 选择 Maddox Batphone、Abiphone 或 `/call`，下次启动时生效。Abiphone 需要提前添加 Maddox，模块会翻页查找联系人。选择 `/call` 会直接发送 `/call maddox`，无需携带电话，也不会为呼叫打开背包、换槽或使用物品。请先确认账号能使用该命令。
- `Slayer Weapon Slot` 选择 Boss 战使用的近战武器槽位，范围为 1–8。
- `Mob Weapon Slot` 选择刷小怪时使用的武器槽位。默认值 `0` 表示两个阶段共用 `Slayer Weapon Slot`。设为 1–8 后，进入 Boss 战时会切回原武器，下一轮刷怪时再切回刷怪武器。两项设置均在下次启动时生效。
- Combat Bot 和 Slayer 会读取主手武器说明里的 [Swing Range](https://hypixelskyblock.minecraft.wiki/w/Swing_Range) 加成。基础距离为 3 格，Dark Claymore 的 `+2` 对应 5 格，括号里的数值不会重复计算。换回没有这项加成的物品后恢复原有近战判定。短弓和技能距离不变。
- 确保已解锁相应任务和区域，有足够的任务费用，并能看到英文的 Slayer 计分板和 Boss 名牌。模块会自动领取奖励和续接任务。**如果已有其他种类或等级的任务，会按原有流程取消并重接。**
- 每次启动时，模块会从首次打开的 Slayer 菜单读取 `Auto-Slayer` 陶瓦的颜色。黄绿色（`lime`）在成功和失败后都自动续接，黄色（`yellow`）仅在成功后自动续接，红色（`red`）不自动续接。运行中修改此设置后，需重启模块才能生效。
- 任务结束时，模块按上述设置直接恢复刷怪或呼叫 Maddox 接任务，不再等待续接消息。死亡后会先返回刷怪区域。如果启动时无法识别陶瓦，模块会提示并按红色处理。
- `Override Mob Rotation Speed` 控制刷怪时的转速，默认关闭。`Override Boss Rotation Speed` 控制 Boss 生成时的转身和战斗转速，默认开启。开启后可分别调整 `Mob Rotation Speed` 和 `Boss Rotation Speed`，范围与全局设置相同（30–60），初始值均为 35。阶段设置优先于 Combat Bot 和全局转速，关闭后沿用原有设置。寻路转速不受影响。
- 持续跟踪同一只 Boss 时，若相邻两帧的瞄准方向突变至少 60°（例如末影人瞬移到身后），角色会重新加速转身。重新瞄准期间，每帧最多按 50 毫秒计算转角，避免掉帧时突然甩头。`Instant` 模式仍会立即转向。
- Boss 走位按任务和阶段自动调整，无需设置启停距离。主动后退导致 Boss 超出近战范围时，会停步、继续瞄准并按 Combat Bot 的攻击频率挥击。Boss 回到范围后可直接命中，连续超出范围满 1 秒才会追击。
- `Slayer Action Delay (s)` 可设为 0–5 秒，步长 0.1 秒，默认在 1–3 秒之间随机取值。发送命令、赶路、切换任务和换厅时使用此延迟。
- 刷怪期间检测到 Boss 生成时，所有 Slayer 都会在两种接战方式中等概率选一次。接手已经开始的 Boss 战时跳过这一步。
    - 停止刷怪，转向最后一只小怪的击杀位置，转完立即接战。水平和俯仰方向各随机偏移最多 30°。
    - 继续刷怪，等一次 `Slayer Action Delay (s)` 后接战。未记录到击杀位置时固定采用这种方式。
- `Slayer Click Delay (ms)` 可设为 100–1000 毫秒，默认在 200–400 毫秒之间随机取值，适用于菜单、背包、电话和 Boss 战中的物品。一般技能在切槽或准备就绪后等一次再右键，右键后再等一次才恢复攻击或使用下一件物品。自动治疗在切到治疗物品后和右键后各独立抽取一次延迟，分别等待各自的一半。等待 Soulcry 或 ME SMASH HEAD 就绪时可以继续近战。短弓切槽和连续射击也遵守此间隔，近战沿用 Combat Bot 的点击速度。
- Combat Bot 近战时按 `Target Lock Jitter` 设置随机移动准星。偏移会超出碰撞箱时，只收回越界的部分，尽量保留另一个方向的移动。刷怪时，若瞄准的位置被方块遮挡，会在跟踪同一目标的过程中转向露出的部位，保留俯仰限速和随机偏移节奏。将偏移设为 0 可关闭随机移动。短弓仍单独瞄准。
- 四种 Slayer 刷怪时，先攻击准星下能直接命中的怪，再保留仍能命中的当前目标。附近有其他可近战目标时，会中断远距离寻路。近战距离按玩家眼睛到目标碰撞箱计算，避免隔着栅栏过早停止寻路。
- 没有可直接命中的怪时，每隔 0.25 秒比较距离、高差、转头角度、遮挡和回程门绕行代价。优先怪在 30 格内获得加分，加分随计分板上的击杀或战斗经验进度递减，到 80% 时归零。当前目标有少量额外加分，减少反复转头。分数接近的候选交给寻路器一起比较，卡住时放宽到所有有效目标。
- Combat Bot 独立运行或 Slayer 刷小怪时，若目标可见且能安全直走到近战范围内，最远可在水平距离 8 格时结束寻路，当刻接着走向目标并转头。
- 转向时可以提前空挥。眼睛到目标碰撞箱的距离在 6 格内时，允许的转向角度差为 20°，进入 4 格和 3 格后分别放宽到 35° 和 60°。预挥只挥动主手，不会触发右键技能。赶路点击、预挥和瞄准后的攻击共用 `Attack CPS` 节奏，换怪时也会保留剩余间隔。Boss 战沿用各自的攻击逻辑。
- 刷怪和追击常规 Boss 时，如果走几步就能在矮墙前命中，会提前结束寻路，走到攻击范围内。遇到栅栏挡路时，会沿原路线寻找能步行到达的拐点。
- Combat Bot 和 Slayer 刷小怪时，正常停止跟进的水平距离为 2.8 格加上主手武器的 `Swing Range` 加成。转向可命中的目标时，进入这个距离后会松开疾跑键，继续步行，最多靠近到正常停距的一半。普通武器为 1.4 格，Dark Claymore 为 2.4 格。准星一旦对准，就恢复正常停距，已在范围内时原地攻击。跟进时会为滑行预留距离，遇到需要跳跃或绕行的障碍会提前停下。
- 换怪或目标横移时，如果正面受阻且无法直接命中，Combat Bot、Slayer 刷怪和常规 Boss 近战会尝试沿墙走一小步再攻击。
- 地面寻路会把平地上能直接通过的斜线路段拉直，避免跟随方格拐点左右摆动。遇到墙角、高低差、悬空或液体时保留原路线。
- 地面寻路的视线和移动都以方块中心为准。直行和缓弯优先按住 W，靠转头调整方向。急转、明显偏离路线或碰墙时才用八方向按键纠偏。下落时根据水平位置跟进路线，避免回头追已经越过的高台。
- 掉头时可以先后退，再侧移，最后向前走，只有向前或斜前移动时才会按住疾跑。刷怪、常规 Boss 追击和脱困回程寻路时，背对路线会暂缓自动起跳，转身期间仍能移动。
- 卡住 1.5 秒后，优先沿原路线走到能绕开障碍的拐点。净位移每增加半格会重新计算这 1.5 秒，避免慢速转弯时误触发脱困。需要跳跃时，会参考下一段路线、跳跃提升、头顶空间和落脚点选择出口。陷入四面受阻的 1×1 坑或寻路失败时，也会尝试跳上相邻平台，或在前后左右 3 格内寻找起跳点。
- 刷怪时，水平净位移或落地高度差达到 3 格、目标受伤或死亡，都会重置位置停滞计时。连续 10 秒没有这些变化就会重试。原地跳跃、在墙角小范围往返和反复换怪不会重置计时。
- 即使角色一直在移动或攻击，连续刷怪 30 秒仍没有增加任务经验或击杀数，也会重试。读不到任务进度时，以当前或最近目标的死亡作为进展。进入 Boss 阶段后停止这两项检查。
- 卡住后第一次重试会先返回刷怪区并确认当前任务。若回程连续寻路失败 4 次或超时，或恢复刷怪后再次卡住，第二次会先传送到对应岛屿再返回。第三次仍无进展会提示并停止，保留当前任务。浮窗的 `No-Target Attempts` 显示重试次数，重新锁定怪物、走出墙角或重新确认同一任务都不会清零。任务取得进展、进入 Boss 阶段或开启新任务后清零。
- 跳跃造成的短暂高度差或视线遮挡不会触发重新选怪。落地后恢复判断，离地保护最长 1.5 秒。怪物死亡或离开区域时仍会正常换怪。
- 误开其他玩家的 `玩家名's Profile` 时，模块会等菜单稳定且鼠标上没有物品后关闭界面并继续任务。呼叫 Maddox 被打断时会重试。
- 战斗沿用 Combat Bot 的视线与目标黑名单。路径沿用 Pathfinding 设置。只勾选已解锁的传送点。
- 公共服务器可能禁止自动操作。请先确认所在环境允许使用宏。

## Boss 近战与地形处理

所有 Slayer 的各等级 Boss 近战默认使用相同的准星检查间隔。通用判定检查准星射线能否在近战范围内碰到 Boss 的碰撞箱，并排除方块遮挡。检查通过后，随机抽取一次 `Slayer Click Delay (ms)`，期间按 Combat Bot 的 `Attack CPS` 继续攻击，到期再检查。检查失败时停止攻击，下一刻重试。更换目标、攻击范围变化或从特殊机制返回近战时，重新检查准星。

进入近战或短弓破盾时，通常先观察一次 `Slayer Click Delay (ms)`。随后每刻预测未来 3–6 刻的相对位置，比较原地停步和八个方向的短按、持续移动。预测会分别计算直走和斜走的加速，考虑潜行、使用物品时的减速、地面摩擦和松键后的滑行。目标瞬移或更换时丢弃旧预测，Boss 刚受击时暂时忽略击退产生的速度。

点按一刻能滑出的距离越长，走位越能容忍小幅间距偏差，也越少为 Boss 短暂的变向提前挪步。攻击距离、视线和落脚安全仍按完整轨迹预测。

战斗和地面寻路共用八方向按键。视角跟着 Boss 转动时，走位会按当前朝向重新选键。松键后仍在沿原方向滑行时，走位评分会继续偏向原方向，减少反复横移和折返。每刻仍可换向，实际按下的方向须通过地形检查。近战和短弓微调会松开疾跑和跳跃，保留装备或机制要求的潜行。

走位没有固定的最小或最大间距。即使距离相同，Boss 冲过来时可以提前侧退，Boss 远离时可以跟进，站稳就能连续命中时可以不动。实际武器射程、视线、落脚安全和特殊机制仍然有效。

- Zombie 观察更长的移动趋势，给迎面逼近的 Boss 留出空间。V 级先处理爆炸和危险地面。
- Spider 根据碰撞箱宽度调整站位，蜘蛛腾空扑来时倾向让开扑击路线。射击卵囊时交给专门的走位逻辑。
- Wolf 使用较短的预测时间，更重视跟上快速变向的目标和保持准星。V 级附身换目标时重新判断。
- Enderman 近战破盾更重视连续命中，破盾后适当拉开距离。短弓优先保留射击视线。信标、激光、治疗和头颅处理优先。

### 地形与攻击距离

- 攻击距离按玩家眼睛到 Boss 碰撞箱的距离判断。走位根据高差、碰撞箱边缘和当前武器的实际射程评估能否继续命中。Boss 被台阶或墙角挡住时，先找射程内露出的身体部位。没有可命中的位置时，尝试向周围八个方向小步移动，恢复视线。
- 直接追击时检查前方的碰撞箱、头顶空间和落差。能迈过的台阶直接走，遇到需要跳跃且能跳过的障碍才起跳。跳跃中继续追击时，视角转动会带动按键切换，尽量保持起跳时选定的落地方向。近战已经可以命中时，Boss 腾空或玩家贴墙都不会单独触发跳跃。
- 近战和短弓走位会检查转向途中、短按后和预计停点的支撑。靠近平台边缘时，还会检查被 Boss 击退的方向，尽量提前侧移或转向平台内侧。退路不足时可以提前结束观察。
- 站在普通或染色玻璃板上且 Boss 在下方时，先检查下方的支撑和停步空间，安全时才走下去。下撤最多下降 5 格。
- 主动拉开距离时会检查实际位移。撞墙或连续几刻走不动时，暂时避开受阻方向，尝试短步和绕行。需要先靠近 Boss 才能绕开障碍时，会预先检查拐点和后续退路。未潜行时也会检查朝低处后撤的路线。
- 常规追击寻路失败后，保留仍然有效的目标，先尝试绕障或跨过台阶。0.75 秒后仍需寻路时，按 Boss 的当前位置重试。追击途中一旦可以命中，便交回近战。Zombie V 追击和撤离时另行检查危险区域和整条路线。

## Failsafe 处理

各个 Slayer 分别保存以下设置。浮窗显示当前值和阈值，每次启动时两项都从 0 开始。

| 选项                       | 默认值 | 作用                                                          |
| -------------------------- | ------ | ------------------------------------------------------------- |
| `Lobby Failsafe Threshold` | 100    | 聊天提及、玩家干扰和反复死亡累计到此值时换大厅。              |
| `Exit Failsafe Threshold`  | 150    | TP、Rotation、Velocity 累计到此值时停止当前 Slayer。          |
| `Intensity Decay per 10s`  | 5      | 每 10 秒从两项中各扣除指定数值，最低降至 0。设为 0 停止衰减。 |

收到全局 `Item Change` 或 `Slot Change` 时直接请求退出，两项分数都不增加。Boss 生成和战斗期间继续计分。直接退出或达到阈值后，浮窗显示 `pending`，等 Boss 阶段结束再执行。衰减不会取消待处理的动作，同时触发时优先退出。

`Repeated Death` 默认开启。最近 5 分钟内每次死亡依次增加 0、25、50、100、200……大厅分。死亡后的复活与落地等待仍按原流程执行。

所有 Slayer 每次换厅前都会停止战斗和寻路，等待一次 `Slayer Action Delay (s)`。常规换厅会等 Boss 阶段结束后才开始计时。上一轮残留的 Boss 计分板不会打断倒计时。等待期间若生成新 Boss，先打完 Boss，再重新抽取并等待完整的延迟。

Boss 生成或战斗期间收到服务器重启提示时，服务器会取消 Boss 并返还生成所需的经验。模块会立即停止追击，按正常延迟换厅。回到刷怪区后继续当前任务，再击杀一只符合任务要求的小怪即可重新生成 Boss。

换厅等待期间若弹出迟到的 Maddox 或 Slayer 菜单，模块会等界面稳定且鼠标上没有物品后关闭菜单。若在等待期间死亡，模块会先等复活保护结束并确认落地，再重新计时。

Crypts 和 Ruins 通过 Hub Selector 换厅。Moonglade Marsh 先执行 `/warp hub`，再用 `/warp galatea` 返回。Spider 和 Enderman 先执行 `/warp hub`，再返回所选岛屿。换厅只清空换厅值，保留退出值。末影人寻路时，从下方列出的末地传送门或任一 Hideout 传送门进入目标区域的预期传送不增加退出值。

## 自动部署、治疗与 Vitality

所有 Slayer 的各等级 Boss 战都默认开启以下两项。请把要用的物品放进快捷栏。开启任一项时，模块会在接完任务后把电话临时换走的物品放回原槽。

- `Auto Healing` 在血量低于 85% 时尝试使用治疗杖，低于 45% 时优先使用 Zombie Sword。
- `Auto Deployable` 在距 Boss 12 格内使用 Power Orb 或 Flare。同时开启自动治疗、血量低于 85% 且快捷栏有 Zombie Sword 时，部署前会按剑的实际消耗预留一次急救所需的 Vitality。余额不够时推迟部署。

开启 `Auto Deployable` 后，手动和自动使用的放置物共用一条记录，换世界时清空。快捷栏里同时有两类物品时，优先使用 Power Orb。状态栏中的 `Orb 13.2/18m 42s` 表示距中心 13.2 格、有效半径 18 格、预计剩余 42 秒。距离前有 `~` 时，中心取使用时的玩家位置。

Orb 放下后的 40 tick 内，模块会在使用位置周围 8 格内寻找新出现的同类盔甲架来校正中心，忽略原有实体。Flare 始终使用发射点。放置后 2 秒内，若尚未匹配到实体且收到无法部署、资源不足或右键方块打开容器的反馈，模块会恢复上一次仍有效的记录。

范围、持续时间和冷却优先读取物品说明。以下默认值参考 [Power Orbs](https://hypixelskyblock.minecraft.wiki/w/Power_Orbs)、[Deployables](https://hypixelskyblock.minecraft.wiki/w/Deployables) 和 [Hypixel 对低阶 Orb 的调整](https://hypixel.net/threads/august-6-0-27-hotfixes-healing-revamp-adjustments.6135988/)。

| 放置物                       | 开始偏向内侧 | 有效半径 | 持续时间 |
| ---------------------------- | ------------ | -------- | -------- |
| Radiant、Mana Flux、Overflux | 12 格        | 18 格    | 60 秒    |
| Plasmaflux                   | 14 格        | 20 格    | 60 秒    |
| Warning、Alert、SOS Flare    | 30 格        | 40 格    | 180 秒   |

近战和短弓走位会比较惯性停止后的落点，接近边缘时优先选择仍能攻击且靠内的安全位置。末影人短弓后撤传送也会优先选择范围内的安全落点。追击、踩信标和避险可以自由出圈。

放置物到期或连续出圈 2 秒后，满足部署条件才会补放。Warning 和 Alert Flare 默认冷却 20 秒，SOS Flare 默认冷却 10 秒。独立的 `Voidgloom Helper` 仍仅在 Boss 出现时尝试部署，已有覆盖时跳过。

血量比例优先采用动作栏显示的当前值和上限。连续 2.5 秒没有收到有效读数时，改用角色的原版血量比例。

各模块从状态栏读取 Vitality 当前值和上限，识别方式参考 Skyblocker 的 [StatusBarTracker](https://github.com/SkyblockerMod/Skyblocker/blob/6549062cd4427d9ceef6fecc7010c6296c14f295/src/main/java/de/hysky/skyblocker/skyblock/StatusBarTracker.java#L37-L44) 和 [图标定义](https://github.com/SkyblockerMod/Skyblocker/blob/6549062cd4427d9ceef6fecc7010c6296c14f295/src/main/java/de/hysky/skyblocker/utils/SkyBlockIcons.java#L5-L17)。如果账号从未显示过 Vitality，请先手动使用一次消耗它的技能来[解锁显示](https://hypixel.net/threads/hypixel-skyblock-0-26-1-new-player-improvements-harvest-feast-changes-healing-revamp-and-more.6127383/)。

切槽前和右键前都会核对物品说明中的 `Vitality Cost` 和 `Mana Cost`。只标注 25 Vitality 的剑或治疗杖在没有法力时也能使用。Power Orb 和 Flare 需要同时满足两项消耗。

物品说明写明 `Mana Cost` 或 `Vitality Cost` 时，只读取数值和紧随其后的 `%`，无需校验图标。[Mana Flux Power Orb](https://hypixelskyblock.minecraft.wiki/w/Mana_Flux_Power_Orb#Usage) 的 `Mana Cost: 50% of max` 按法力上限计算，溢出法力计入可用余额。只有以 `Costs` 开头且省略资源名的行才需要根据后面的文字或图标区分消耗类型。

资源不足、必要的消耗信息缺失或所需资源的读数已过期（3 秒）时，跳过该物品，继续战斗。使用消耗 Vitality 的物品后，等新的状态栏读数再安排下一次消耗。收到 Vitality 不足提示时，至少暂停这类物品 1.5 秒。

## Atoned Horror

在 Auto Zombie Slayer 中将 `Slayer Tier` 调到 V，以下设置在下次启动时生效。

| 选项           | 默认 | 行为                                                                     |
| -------------- | ---- | ------------------------------------------------------------------------ |
| T5 Survival    | 开   | 进入 Boss 战后独立处理 TNT 和核爆，关闭后沿用旧版 T5 走位。              |
| T5 Diagnostics | 关   | 为新旧策略记录本地战斗数据，浮窗显示本次启动以来的 T5 死亡场数和总场数。 |

进入 Boss 阶段后，连续两次确认归属名牌再攻击。紧急避险优先于近战走位。遇到危险时先检查八个方向的落脚点和沿途风险，路被挡住时再寻路。短暂丢失目标期间继续避险。浮窗中 `DODGE` 表示闪避，`RETRY_ESCAPE` 表示寻路脱险，`BLOCKED` 表示暂未找到可走的路线。

检测到对应 Boss 的 `Boom!`，或其附近出现多块新基岩且 Boss 停住时，锁定爆心并撤离（`EVACUATE`）。以 9.5 格为初始安全距离，留出额外余量后在圈外等待（`HOLD`）。圈外仍会躲避 TNT。浮窗按 5 秒估算倒计时，实际恢复追击还要检查预警和 Boss 移动。

开启 `T5 Survival` 后，闪避、撤离或暂时受阻时仍可攻击近战范围内的 Boss。`RETRY_ESCAPE` 期间，等待寻路结果或重新计算路线时会继续瞄准和攻击 Boss。路线通过安全检查后，视角优先跟随路线，仍能命中时继续攻击。

V 级也使用通用的 `Auto Healing`，与 `T5 Survival` 分开设置。治疗期间继续避险，切回近战武器后再攻击。

诊断开启后，每场结算向 `V5Config/ZombieT5.jsonl` 追加一行，包含策略、起点、延迟、TPS、危险持续时间、移动响应、最低血量、治疗状态与最近 5 秒的坐标和按键。按 `enhanced` 区分策略，按 `thermo` 区分是否触发核爆。用 `death` 场数除以总场数计算 Boss 阶段全因死亡率，另看 `kill`、`failure`、`timeout` 和 `interrupted`。诊断中的死亡统计与浮窗的任务计数相互独立。

T5 战斗机制参考 [tiger3123/AutoRevenant-Hypixel-Skyblock](https://github.com/tiger3123/AutoRevenant-Hypixel-Skyblock/tree/f8a99625d30e14f7349b78b858dcbacce4e2889d)。[上游 MIT 许可](slayer/AutoRevenant.LICENSE) 随包保留。

## Tarantula Broodfather

在 `Auto Spider Slayer` 中选择 `Slayer Tier` 和 `Farm Area`，把 `Slayer Weapon Slot` 设为近战武器所在的快捷栏槽。默认从 I 级开始。III–V 级还需在快捷栏的另一个位置备好弓和可用的箭。启动时若缺弓，模块会在接任务前停止。

| 刷怪区               | 前往方式                                                           | 主要目标                          |
| -------------------- | ------------------------------------------------------------------ | --------------------------------- |
| Spider Mound（默认） | `/warp spider`，已在 Pathfinding 启用 `nest` 时优先用 `/warp nest` | 地表蜘蛛和 Broodmother            |
| Arachne's Burrow     | `/warp spider`，已启用 `arachne` 时优先用 `/warp arachne`          | 洞穴内的蜘蛛，避开 Arachne 召唤区 |
| Burning Desert       | `/warp crimson`，首次前往时可能分段寻路                            | Flaming Spider 和 Vanquisher      |

Spider Mound 的寻路目标是 `(-186, 87, -302)`。正常启动时，若角色已在刷怪区范围内落地，且计分板显示 Spider Mound 或距离目标不超过 8 格，就会跳过寻路，直接联系 Maddox。

选择 Burning Desert 时显示 `Slayer Area Player Limit`，默认 2，范围 0–5，设为 0 关闭人数换厅。每个任务开始刷怪时记录一次区域内已加载的玩家。自己在区域内时计 1 人，其他玩家只有同一 UUID 连续两次出现才计入，NPC 不计。首次接手进行中的任务会记录一次，原任务寻路重试不重复记录，换厅后重新开始统计。

浮窗的 `Area Players` 超过上限时，聊天栏会先显示人数、上限和本次抽取的 `Action Delay`。等待结束后，模块会显示实际等待的毫秒数，再发送 `/warp hub`，随后返回 Crimson Isle。默认设置下，自己和一位连续出现的玩家可以继续刷怪，有两位其他玩家连续出现才会换厅。

刷怪阶段会给 Slayer 小 Boss 加分，在 Burning Desert 也会给 [Vanquisher](https://hypixelskyblock.minecraft.wiki/w/Vanquisher) 加分。V 级的 [Primordial Jockey](https://hypixelskyblock.minecraft.wiki/w/Primordial_Jockey) 是蜘蛛骑骷髅，模块会锁定下方的骷髅，即使名牌还没出现或暂时消失。普通 Spider Jockey 是骷髅骑蜘蛛，模块会锁定下方的蜘蛛。

进入 Boss 阶段后，模块会把骑手和下方的蜘蛛视为同一个目标，连续两次确认归属后再攻击本体。

若 Boss 已出现但浮窗仍显示 `Target: None`，可查看 `State` 判断识别进度。

| State                       | 含义                                                   |
| --------------------------- | ------------------------------------------------------ |
| `Finding your Broodfather`  | 还没找到与 Boss 名牌匹配的蜘蛛。                       |
| `Matching boss owner`       | 已找到候选，但还没匹配到自己的归属名牌。               |
| `Confirming boss owner`     | 已匹配到自己的归属名牌，等待第二次确认。               |
| `Conflicting boss owners`   | 自己和其他玩家的归属名牌指向同一只蜘蛛，等待名牌分开。 |
| `Boss owner mismatch`       | 追踪时只匹配到了其他玩家的归属名牌，已解除锁定。       |
| `Waiting for combat target` | 已确认归属，等待 Combat Bot 选中目标。                 |

- I–II 级全程近战。III–V 级每轮 `Web of Lies` 收到孵化提示或检测到停驻的 Boss 附近有新蛛网时，开始计算 `Slayer Action Delay (s)`。期间照常近战、追击和走位，到时切弓预瞄。若约 6 秒仍未发现卵囊，本轮等待结束。
- 卵囊提前出现或未收到预瞄信号时，只等一次 `Slayer Click Delay (ms)` 就切弓射击。已在预瞄时直接瞄准卵囊。同一轮的重复提示、连续跳跃和新增卵囊不会重置计时。Boss 重跳时，模块会检查新落点及其斜上方。
- 上方有方块时，卵囊可能只比 Boss 略高。清完高处的卵囊后，模块会继续射击低处的卵囊。只要卵囊仍有血量且倒计时大于零，即使被平台挡住或倒计时刷新，也会继续追踪。
- 多个可见卵囊两两相距小于 0.5 格时，优先朝它们的中心射击。中心被挡时改为单独瞄准。HUD 中的 `6+6 HP` 表示同时瞄准两个各有 6 点血的卵囊。模块会分别记录每个卵囊的预计伤害，按实际剩余血量补射。
- `Egg Sacs` 显示剩余卵囊数量和当前目标的血量。III、IV、V 级每轮分别有 2、3、4 个卵囊，每个分别有 3、6、9 点血。模块会优先选短弓，参考弓的物品说明、Duplex 和已射出的箭估算所需箭数。推荐 [Mosquito Shortbow](https://hypixelskyblock.minecraft.wiki/w/Mosquito_Shortbow) 或 [Spider Shortbow](https://hypixelskyblock.minecraft.wiki/w/Spider_Shortbow)。普通弓会拉满再放箭。
- 近距离射击时，卵囊后方的墙不会触发走位。若右键会与卵囊的盔甲架交互，模块会先安全拉开距离再射击。
- 预瞄后退时会避开平台落差。卵囊中心被挡时，模块会检查露出的部分和箭射出时的路径。出现 `Moving to see Egg Sacs` 时，会在 6 格内寻找安全射位，必要时沿墙移动或潜行微调。若掉到低处且下层没有射位，会持弓尝试跳回平台。
- 若卵囊的名牌和头颅标记暂时都无法识别，但同一实体仍在原位，模块会保留目标最多 2 秒，等标记恢复后再射击。卵囊消失或血量归零时会停止瞄准它。
- 切弓时会停止近战追击和绕障。普通弓拉不开时，模块会松开右键并稍后重试。若反复出现 `Cannot draw bow (check arrows)`，请检查是否还有可用的箭。
- `Bat Barrage` 仅在 IV–V 级显示，默认 `Ignore`。选择 `Bow` 会在等待卵囊时射击附近可见的蝙蝠。选择 `Giant's Sword + Bow` 时，若快捷栏有 [Giant's Sword](https://hypixelskyblock.minecraft.wiki/w/Giant%27s_Sword)，会先朝范围内的蝙蝠群尝试使用 Giant's Slam，再用弓射击。技能按 30 秒冷却处理。卵囊出现后优先射卵。
- V 级第一形态倒下后继续寻找自己的 Conjoined Brood。第二形态恢复近战，收到任务完成消息或计分板结算后才计为完成一次任务。

刷怪目标、机制与传送点见社区 Wiki 的 [Spider Slayer](https://hypixelskyblock.minecraft.wiki/w/Spider_Slayer)、[Tarantula Broodfather](https://hypixelskyblock.minecraft.wiki/w/Tarantula_Broodfather) 和 [Fast Travel](https://hypixelskyblock.minecraft.wiki/w/Fast_Travel)。路线与阶段识别参考 OpenNebula 的 [刷怪区](https://github.com/foamcage/OpenNebula/blob/04605010914fdfda51a0314522fef0cd87865516/src/main/java/zip/nebula/client/feature/slayer/core/SlayerAreaRegistry.java#L525-L545)、[蜘蛛战斗流程](https://github.com/foamcage/OpenNebula/blob/04605010914fdfda51a0314522fef0cd87865516/src/main/java/zip/nebula/client/feature/slayer/TarantulaSlayerFeature.java) 和 [卵囊识别](https://github.com/foamcage/OpenNebula/blob/04605010914fdfda51a0314522fef0cd87865516/src/main/java/zip/nebula/client/feature/slayer/tarantula/TarantulaEggScanner.java)。

## Sven Packmaster

`Farm Area` 默认选中 Ruins。选择 Moonglade Marsh 时，请在快捷栏备好 Superboom TNT 或 InfiniBoom™ TNT。模块会通过 `/warp galatea` 传送，走到 `(-629, 89, 44)` 附近。若通道封闭，会朝 +Z 方向用 TNT 右键点击墙面（X 为 −631 至 −629，Y 为 90 至 92，Z 为 46）。通道打开后继续前往 `(-615, 73, 71)` 附近的 [Restless Cave](https://hypixelskyblock.minecraft.wiki/w/Restless_Cave)，猎杀 Restless Spirit 和 Poochtergeist。

前往洞口和洞内刷怪点时，通用寻路会把水面和陆地一起规划。游泳沿用陆地的视点选择和平滑转向，角色朝视线方向前进，在急转弯时先松开前进键转头。水中受阻时会先对准附近节点，仍无进展时沿来路后退，临时避开受阻点重新寻路。跨越深水需要带有水面寻路支持的 V5Loader。

水面上只有一格空气时，角色会降低浮水高度，游出桥底再上岸。若传送到紧贴水面的桥板下，寻路会尝试从连续的两格深水中游到有空气的位置。低桥通行需要同时更新脚本和 V5Loader，并重启客户端。

水陆路线共用 `Settings → Pathfinding` 中的渲染开关。`Render Key Nodes` 显示蓝色关键节点和出入水位置，`Render Floating Spline` 用青色直线段连接路径点，`Render Look Points` 显示紫色视点。

`Auto ME SMASH HEAD` 默认开启，适用于各等级 Boss 战。将 `Slayer Weapon Slot` 设为 [Edible Mace](https://hypixelskyblock.minecraft.wiki/w/Edible_Mace)、Shaman Sword 或 Pooch Sword（含碎片升级版）所在的槽位。每次右键后，模块从聊天中的 `Removed N Bloodfrenzy!` 读取移除层数。基础冷却为 2 秒，每移除一层再加 2 秒。`No Wolf Slayer Boss found!` 按 0 层处理。冷却结束后还会等待一次 `Slayer Click Delay (ms)` 再右键。

[V 级](https://hypixelskyblock.minecraft.wiki/w/Sven_Packmaster#Tier_5) 战斗中，模块会自动追踪自己的 Packmaster Soul，无需开启 `Wolf Slayer Helper`。通常攻击本体，附身期间优先瞄准被附身的狼，准星对准本体或这只狼都可以攻击。

若连续两次准星检查都发现同一只狼挡在目标前方，模块会尝试小步侧移。

本体的 X、Z 坐标不变且 Y 上升超过 1.5 格时，模块判定为附身前摇并暂停攻击。每次前摇开始时，若本体可见，模块会等概率选择持续注视本体或看向本体四周的一个随机位置。若本体隐身或被遮挡，模块会看向附近的随机位置，本次前摇内不再追踪本体。

本体附身或脚下重新有地面时，前摇结束。若本体血量高于 20M 且不超过 40M，模块会等待一次 `Slayer Action Delay (s)` 再恢复攻击。

## Voidgloom Seraph

在 `Slayer Tier` 选择任务等级，默认 IV。各等级共用下列选项，按实际出现的机制响应。新配置使用表中的默认值，已有配置保留原来的选择。

在 `Farm Area` 选好地点并把要用的装备放进快捷栏。末影人模块临时从背包换入电话时，会在接完任务后把被换走的装备放回原槽。交换期间请勿移动物品。独立的 `Voidgloom Helper` 在 Slayer 运行期间暂停操作。

模块优先使用已勾选的 `/warp sepulture` 或 `/warp drag`。从 `/warp end` 出发时会先走到 `(-537, 101, -269)` 附近，朝 −X 跳入大坑。若落在中途的平台上，会寻找附近能继续跳下的位置。Y 低于 35 并落地后立即开始下一段，路线切换不套用动作延迟。浮窗的 `Route` 显示当前路段。

| 目的地                 | 入口与到达方式                                                                                                                    |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Dragon's Nest          | 走到 `(-627, 14, -275)` 附近，朝 −X 跳下平台，落到下层。                                                                          |
| Void Sepulture         | 靠近后接管移动，按当前速度减速并走向固定中心 `(-562.5, 6, -314.5)`，传送到墓地后才结束赶路。                                      |
| Zealot Bruiser Hideout | 先走到 X = −616 的两扇门之一的 +X 侧，再走进门内。门的 Y 范围为 5–11，Z 范围为 −272 至 −267 或 −283 至 −278。进门超时会换另一扇。 |

在 Void Sepulture 刷怪、巡逻或追击 Boss 时，寻路会尽量绕开 `(-567, 6, -319)` 的回程门。追信标、躲激光和持弓后撤也会检查移动路线。瞬移只检查落点，可以越过门。若战斗中从这里传回入口附近，模块会暂停追击并重新进门。若在入口中心停留 0.8 秒仍未传送，会检查周围落脚点，尝试走出再进入。回到墓地后继续原战斗阶段，保留 Boss 和信标计时。这次往返不增加 Slayer 的退出值，通用传送提示仍可能出现。

从大坑前往龙巢或 Hideout 会经过 `(-594, 21, -275)` 附近的龙门。门关闭时，模块会切到 `Slayer Weapon Slot`，对准门体按 Combat Bot 的点击速度连续左击。通道打开后立即继续走。到门前 20 秒仍未通过时，即使 Tab 暂时缺少区域信息，也会安排换厅，经 `/warp hub` 返回末地。计分板可读时会核对大厅编号，回到原大厅则重试，连续最多换 4 次。

刷怪时会给区域内的 Voidling Devotee、Voidling Radical、Voidcrazed Maniac 和匹配的 Special Zealot 加分。进入 Boss 阶段后，连续两次确认归属名牌对应自己的末影人，才开始攻击。浮窗显示当前阶段、剩余 Hits 或信标倒计时，以及从名牌读到的血量。

| 选项                    | 默认 | 生效条件与行为                                                                            |
| ----------------------- | ---- | ----------------------------------------------------------------------------------------- |
| Bow Hitshield           | 关   | 用 Terminator 或 Juju Shortbow 瞄准 Boss 碰撞箱可见下沿，距离过近时持弓后撤并尝试绕开障碍 |
| Bow Aim Offset (blocks) | 0    | 仅开启 Bow Hitshield 时显示。从碰撞箱可见下沿向上偏移 0–1 格，步长 0.01 格                |
| Summon on Hitshield     | 开   | 追踪自己的召唤物，护盾期间按需站立召唤，最多补召一次。需预先选好灵魂                      |
| Adaptive Nukekubi       | 开   | 血量充足时减少单个头颅对输出的打断，低血量或躲激光时及时处理                              |
| Auto Soulcry            | 开   | 优先使用近战槽中带 Soulcry 的武士刀，其次查找快捷栏。技能冷却 4 秒                        |
| Damage Buffs            | 关   | 近战输出时，血量和法力允许才使用 Weird Tuba 或 Fire Veil Wand                             |
| Final Destination       | 开   | 近战和短弓破盾期间保持潜行，使用技能、切换物品和持弓后撤时也保持潜行                      |
| Etherwarp on Hitshield  | 关   | 持短弓破盾且 Boss 太近时，寻找有视线的安全落点拉开距离                                    |
| Etherwarp to Glyph      | 开   | 远处或难以跳上的信标可使用瞬移，失败或超时后恢复步行和跳跃                                |

开启 `Auto Healing` 后，末影人战斗中血量危急时还会短暂拉开距离。

开启召唤后，模块会根据聊天回执和自己的召唤物名牌更新浮窗的 `Summons`。确认有护盾且没有存活召唤物时，站立使用 Reaper Scythe、Summoning Ring 或 Necromancer Sword。点击后继续破盾，等待 2 秒确认。未收到确认，或已见过的名牌全部连续消失 1 秒，才考虑补召。收到法力不足提示后等 3 秒再试，收到 Seraph 收回提示后本轮停止召唤。每轮最多实际右键两次。开启自动治疗且血量低于 45% 时优先治疗。

开菜单、回程或名牌短暂消失不会重置本轮召唤次数或短弓停用状态。只有观察到破盾后掉血或 Hits 明显回升才开启新一轮。启用 `Final Destination` 时，进入近战或短弓破盾就按住潜行。

短弓默认瞄准碰撞箱的可见下沿。头部被遮挡时仍会寻找露出的身体部位。调高 `Bow Aim Offset (blocks)` 可让准星上移。若偏移后的位置被挡住，仍瞄准可见下沿。准星与碰撞箱之间有方块遮挡时不会射击。

短弓破盾会预判 Boss 逼近和自己的滑行，选择原地射击、侧移或后撤。预计需要持续后退或退路受阻时，才考虑已启用的瞬移。瞬移冷却中或找不到落点时继续步行。缺弓、看不到目标或超过 16 格时会改用近战。持弓就绪后，若连续 2 秒护盾数没有变化，本轮改用近战。后撤时，每拉开至少 0.5 格会重新计时，困在台沿时也能切回近战。

启用 `Final Destination` 后，近战优先使用潜行也能命中的位置。只有站立时才能命中 Boss 时，模块会松开潜行，直到可以恢复潜行攻击。短弓后撤也会检查受阻方向和玻璃板下的落脚点。

追击超出近战范围的 Boss 时，若潜行会卡在边缘，模块会检查前方落脚点。确认落差不超过 5 格且有足够的停步空间时，会临时松开潜行，离开边缘后恢复。回血或单独注视头颅时，优先在同一高度后撤，无路时再检查低处的落脚点。

同时开启 `Bow Hitshield` 和 `Auto Soulcry` 时，整轮破盾期间都会跳过 Soulcry，包括短弓暂时无法使用、改用近战的情况。破盾后恢复自动施放。

Soulcry 就绪后，等待一次 `Slayer Click Delay (ms)`，期间照常攻击。到时松开左键并选中武士刀，下一刻确认武器就绪后右键。近战槽就是武士刀时，右键后的下一刻即可继续按原点击速度攻击。需要换回近战武器时，等切槽完成再攻击。

两项瞬移都需要带 Etherwarp 的 AOTV 或 AOTE。每次瞬移先按 `Boss Rotation Speed` 平滑转向，对准落点后再按 `Slayer Click Delay (ms)` 等待一段时间，然后右键。等待期间准星偏离落点时，重新对准后再计时。关闭 Boss 转速覆盖后，优先使用 Combat Bot 的自定义转速。两处覆盖都关闭时，使用全局转速。

开启 `Etherwarp to Glyph` 后，水平距离超过 4 格时优先尝试瞬移。4 格内的高处信标若超出当前跳跃能力，或直接攀登受阻，也会尝试瞬移。角色必须站稳，落点有效且剩余时间超过 1.5 秒。模块会从潜行视角检查信标中心和靠近玩家的侧面，在减速时持续修正准星，直接对准可见的信标。近处凸台挡住视线时，若后方或侧面有能看见信标的安全位置，会短暂移开。

每个信标最多右键瞬移一次。远处的尝试若在点击前中断，靠近后遇到高台还能重新瞄准。一次瞬移最多等待 1.5 秒，并为步行预留至少 0.8 秒。瞬移超时、装备或法力暂时不可用、剩余时间不足以完成转向和点击时，模块会步行。

落地方块更新缺失或不匹配时，模块会在最后一次看到信标飞行后的 1.3 秒内检查轨迹附近的方块。补扫按最后一次观测时间计算 5 秒倒计时。

若信标落在回程门范围内，模块会寻找门外可以从侧面接触信标的相邻格，只步行前往。四周都没有安全落脚点时，继续处理其他战斗机制。

信标与辐射重叠时，模块会按光束转速、高度和范围逐刻检查前方路线。接近信标后，也会检查抵达后 10 刻内的风险。时间充足时先躲避即将扫过的光束。扣除预计路程、高差、延迟和绕路余量后时间紧张时，继续赶往信标。辐射期间只有实测光束转速可用，且预计转向、点击、传送和落地停留都安全时，才会尝试瞬移。右键前会再次检查。

确认 Yang Glyph 落地后，模块会停止追击 Boss，优先朝信标中心移动。视线被挡时会提前检查前方地形，按当前跳力和头顶净空判断能否翻越障碍。直线走不通或连续 0.45 秒没有进展时，会寻找通往信标或相邻落脚点的路线。绕行时可以先后退、再转弯或跳上台阶，直线可通后重新朝信标移动。

靠近高处信标时，会把信标本身的高度算入落脚高度，必要时检查周围两圈的台阶，分段上跳。起跳时会短暂保持跳跃键，避免切槽或取消瞬移打断跳跃。孤立高台没有台阶时，会尝试靠近并在跳跃可及的范围内接触信标侧面。前往低处的信标时，会检查信标旁的地面，最多允许下降 5 格。Boss 短暂离开视野不会打断已确认的信标。信标消失或倒计时结束后停止绕行并恢复战斗。

信标消失后，返回 Boss 沿用常规追击的动态按键。背对 Boss 时可以边转身边后退或侧移，遇到回程门时优先沿安全路线绕行。

辐射识别参考 Skyblocker 的 [骑乘判定](https://github.com/SkyblockerMod/Skyblocker/blob/67c8eccaa6a63a6712470ea4f3626f93e45ec2b3/src/main/java/de/hysky/skyblocker/mixins/EntityMixin.java#L57-L71) 和 [激光计时器](https://github.com/SkyblockerMod/Skyblocker/blob/67c8eccaa6a63a6712470ea4f3626f93e45ec2b3/src/main/java/de/hysky/skyblocker/skyblock/slayers/boss/voidgloom/LazerTimer.java#L21-L32)。检测到自己的 Boss 骑上盔甲架时开始计时，每轮持续 160 个游戏刻（通常为 8 秒），从开始算起 10 秒内不重复触发。下坐骑、光束消失或进入破盾都不会重置计时。附近的守卫者光束用于判断起跳时机、步行路线和瞬移风险。

前 2 秒继续攻击并跟踪光束。玩家血量高于 50% 时，先记录 Nukekubi 头颅，等进入躲避阶段再注视。血量为 50% 或更低时，仍会立即处理可注视的头颅。2 秒后暂停近战、召唤和短弓射击，边躲避激光边处理头颅。信标在两个阶段都优先处理。辐射结束后恢复攻击，若护盾仍在则继续破盾。

躲避时会根据光束与玩家的相对转速、延迟和跳跃提升判断起跳时机。起跳前优先寻找从脚下起至少有 7 格净空的位置。检查头顶空间时，会在玩家碰撞箱四周各留出 0.15 格余量，并沿预计移动路径检查方块边角。激光临近时，如果当前位置能完成本次跳跃，就按时起跳。

水平距离不足 4 格时，角色会尝试远离 Boss，可以在后撤的同一刻起跳。腾空后仍会根据惯性和预计落点继续拉开距离，无需等待侧移延迟或跳到 4 格高。预计靠惯性就能退到 4 格外时，松开方向键。后撤路线不安全时，只要原地跳跃安全，仍会按时起跳。

激光期间追信标和躲避激光共用最近一次站稳的位置。起跳前和腾空时都会根据当前速度、移动按键和冲刺起跳的惯性，检查预计落点和停步位置。预计会冲出平台且下方 5 格内没有支撑时，先松开方向键，必要时推迟起跳或在空中反向减速。即使信标在半空中消失、侧移延迟尚未结束或已开始回落，防坠落检查也会持续到落地。

落稳后若仍在躲避激光，模块会重新检查头顶净空。低顶下无法起跳时，会沿有支撑的方向寻找出口。在窄道里转向 Boss 时，即使移动方向斜对着墙，也会检查能否沿墙走出去。找不到直接出口时，优先探索新位置，必要时沿原路退回。

站在高台上时，会检查周围落差不超过 5 格的地面，按实际落脚高度判断净空，并根据速度和落差预留停步空间。走下高台并落稳后，再判断起跳时机。按下跳跃后未能离地或撞到顶时，会暂时避开原起跳点，在新的位置重新检查净空和落脚点。

每次起跳时抽取一次 `Slayer Click Delay (ms)`。延迟结束且脚底比起跳点高出 4 格以上时，才考虑逆着激光旋转方向侧移。起跳点或当前位置离 Boss 不足 4 格、移动受阻、预计会靠近 Boss，或无法确认能落在两束激光之间时，放弃侧移。每刻都会把惯性算入预计落点，单次跳跃绕 Boss 的预计转角限制在 15° 内，并为下一次起跳留出时间。回落到 4 格或以下时停止侧移。

开启 `Adaptive Nukekubi` 后，非辐射期间血量高于 50% 时，等出现两个头颅或首个头颅已出现 5 秒再处理。血量降至 50% 及以下或进入激光躲避阶段时，单个头颅也会立即处理。关闭后在非辐射期间恢复逐个处理。所有模式都只注视已停止移动且视线可达的头颅，优先选择转头角度小的目标。

## 扩展其他 Slayer

1. 在 `modules/combat/` 增加一个模块文件并在 [modules/loader.js](../loader.js) 导入。Hub 区域可参照 [WolfSlayer.js](WolfSlayer.js) 配置 `HubSlayerMacro`。其他岛屿可以继承 [SlayerMacro](../../utils/slayer/SlayerMacro.js)，指定任务名、等级范围、刷怪目标、区域边界和传送方式。
2. 通用层处理接取、奖励、电话、赶路、死亡恢复、超时重试、目标切换、Failsafe 计分和停机清理。用 `queueLobbySwitch(reason)` 请求换厅，通用层会在延迟结束后调用 `switchLobby(waitedMs)`，默认经 Hub 返回目标岛屿。可按需覆盖 `switchLobby(waitedMs)`、`onIsland()`、`warpCommand()` 或 `checkPopulation()`。有平台或传送门的区域可参照 [EndermanRoute](slayer/EndermanRoute.js)，在模块里覆盖 `atFarmArea()` 和 `travel()`。寻路坐标采用脚下支撑方块坐标。
3. 常规 Boss 使用 [GenericSlayerBoss](../../utils/slayer/GenericSlayerBoss.js)。用 `bossModule` 为所有等级指定实现，参照 [EndermanSlayer.js](EndermanSlayer.js)。用 `bossModules` 覆盖特定等级，参照 [ZombieSlayer.js](ZombieSlayer.js)。默认近战由 `fightMelee()` 调用 [SlayerTerrain](../../utils/slayer/SlayerTerrain.js) 检查视线和落脚点。专属机制结束后可回到默认近战。需要独立寻路时，参照 [AtonedHorrorBoss](slayer/AtonedHorrorBoss.js) 复用 `meleeHit()`、`moveOnTerrain()` 和 `trackForAttack()`，并通过 `isMeleeStepSafe()` 排除危险位置。
4. 通用部署和治疗由 [SlayerGear](../../utils/slayer/SlayerGear.js) 处理，可通过 `gearClass` 指定子类来增加武器技能。`tickTarget` 返回 `false` 时交回 Combat Bot 追击和攻击。自行换装的实现需在 `pause()` 和 `stop()` 清理按键、旋转与寻路。

T4 战斗机制参考 [tiger3123/AutoVoidgloom-Hypixel-Skyblock](https://github.com/tiger3123/AutoVoidgloom-Hypixel-Skyblock)，按 V5 的 Combat Bot、Pathfinder、FastEtherwarp 和 Rotations 接口实现。[上游 MIT 许可](slayer/AutoVoidgloom.LICENSE) 随包保留。
