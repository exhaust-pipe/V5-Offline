# Bazaar macros

Bazaar to NPC、Buy Order to Sacks 和 Gemstone Flip 收到全局物品变更、快捷栏切换、死亡或需要处理的位置、朝向、速度修正时，都会停止交易。即使首次死亡计 0 分，交易界面也可能已经失效，因此也会停止。聊天提及和附近玩家提醒不会中断交易。

停止后会取消待执行的点击、输入和重试，旧行情请求返回后不会恢复操作。已提交的订单可能仍在成交，请先核对订单和背包，再决定是否手动清理。Gemstone Flip 停止时会一并取消自己启动的领取任务。

下文介绍的 Buy Order to Sacks 和 Gemstone Flip 位于 Bazaar 分类，需要 Cookie Buff 的远程 Bazaar 权限和相应的 sacks。Gemstone Flip 领取 Flawless 宝石还需要物品栏空间。点击和输入分别使用随机延时，默认均为 250–450 ms。界面超时或领取空间不足时停止，不会自动重试下单。

获取 Hypixel Bazaar / 物品数据失败、返回数据无效或请求超过 25 秒时，采用与 Bazaar to NPC 相同的等待规则：每次随机等待 30–60 秒，最多重试 3 次，聊天和状态栏显示等待时间及次数。成功后继续取数前的流程，下次取数重新计算重试次数；连续 3 次重试仍失败才停止。等待期间保留订单、领取和清理状态，关闭 macro 会取消待执行的重试，过期请求的返回结果也不会恢复操作。

## Buy Order to Sacks

- 独立运行时只领取显示 `Shift Left-click to claim into Sacks!` 的 BUY 订单。部分成交和完全成交都用 Shift + 左键直接存入 sacks。跳过只有 `Click to claim!` 或仅能领到物品栏的订单，不操作 SELL 订单。
- 每次点击后等待订单刷新，按槽位、同类订单数和领取数量核对进度。还有可领取物品时继续分批直存。若 2 秒内看不到进度，会重新打开订单列表复查，连续 3 次点击均无进展则停止。
- 重挂或清理时，先领完已成交物品，再撤销未成交部分。若撤单时提示 `[Bazaar] You have goods to claim on this order!`，会重新检查并按指定方式领取新成交的物品。若仍有物品且无法按指定方式领取，会保留该单并报错停止。
- GUI 白名单为空时领取所有支持直存的买单，黑名单优先。名单使用逗号分隔的完整物品名或 SkyBlock ID，不区分大小写。直存无需查询市场价格，使用名单时可通过物品数据匹配 ID。
- 每个订单槽位独立扫描，同名订单逐笔处理。结束前重新打开订单菜单复查，无法确认领取状态时停止。中断后会按当前订单继续领取。同一次脚本运行中，尚未确认的物品栏领取和撤单会在下次启动时复查，名单需包含相应物品。

其它 macro 可以调用导出的单例。调用方应暂停自己的 GUI 操作，并在关闭时取消它启动的领取任务：

```js
import { buyOrderToSacks } from './BuyOrderToSacks';

const started = buyOrderToSacks.start(
    {
        owner: this,
        whitelist: ['FLAWED_AMETHYST_GEM', 'Fine Ruby Gemstone'],
        blacklist: [],
        filledOnly: true,
        cancelOrders: false,
        clickDelayRange: { low: 250, high: 450 },
        inputDelayRange: { low: 250, high: 450 },
    },
    (result) => {
        if (!result.success) {
            // A full sack or interrupted transfer must stop the caller too.
            this.fail(result.reason);
            return;
        }
        this.resume();
    }
);

if (!started) this.fail('Buy Order to Sacks is busy.');
```

接口中的 `whitelist: null` 或省略名单表示所有物品，`whitelist: []` 表示不领取任何物品。名单接受数组或 Set。`filledOnly` 默认为 `false`。`cancelOrders: true` 会领取并取消匹配的购买订单（优先于 `filledOnly`），用于清理或重挂。回调返回 `success`、失败时的 `reason`、最新 `orders`，以及成功时的 `cancelledOrders`（包含未成交数量 `remaining`）。`start` 在忙碌时返回 `false`，不会接管已有任务。`cancel()` 停止当前领取任务并回调失败。

可选的 `keepInInventory(order)` 返回 `true` 时，使用普通左键领取并确认物品栏里该物品的数量增加。其余物品只通过 Shift + 左键直接存入 sacks。`keepOrdersOpen: true` 允许调用方复用已打开的订单页，并在领取成功后留在该页继续巡检。

重挂时可同时传入 `cancelBelowPrice`，只取消单价低于该价格的订单。配合 `filledOnly: true` 时，只领取完全成交订单和需要取消的低价订单，同名但未被超价的未满订单会保留。

## Gemstone Flip

支持 Amber、Amethyst、Jade、Jasper、Ruby、Sapphire、Topaz、Opal、Aquamarine、Citrine、Onyx、Peridot 共 12 种宝石；只包含 Rough、Flawed、Fine、Flawless。

- `Specify Gemstone Types` 默认关闭，允许全部种类；打开后通过二级 `Gemstone Types` 设置各类开关。
- Rough 默认关闭，其余三档默认开启；不包含 Perfect。
- `Minimum Profit (%)` 默认 5%，按 `(NPC 售价 − 买单单价) / NPC 售价` 计算，和 Bazaar to NPC 相同。
- `Order Limit` 默认 14，可设置 14–28，计入已有的其它买卖订单。`Maximum Order Spend (M)` 默认 5。单笔数量按近一周成交量折算的半小时成交量（`sellMovingWeek / (7 × 24 × 2)`，向下取整）估算，Flawless 上限为 256，Rough / Flawed / Fine 上限为 71680，并受预算和游戏菜单上限约束。重挂时还会限制为未成交的剩余数量。
- `Price Check Interval (s)` 可选 10–120 秒，默认在 30–60 秒之间随机。完成一轮检查和下单后开始等待下一轮。
- 预估 `Item Profit/hr = (NPC 售价 − 买单单价) × 订单数量 × 2`，使用与 Bazaar to NPC 相同的半小时成交量估计；按该值从高到低下单。
- 等待期间保持 Bazaar Orders 界面打开，定期读取现有界面，只领取完全成交订单，并补充空出的订单位置。定时价格检查先用 Bazaar API 的最高买价筛选可能被超价的订单，再进入商品界面核实实际买价；没有需要处理的订单或空位时保持订单界面打开。检查实际买单价格后，只有被更高买价超过的未满订单才会领取、取消并尝试重挂；同名订单逐笔比较价格，不因订单重复或进入 checking 阶段就领取未满订单。重挂仍受所选名单、利润、成交量和预算限制，下单和确认前再次校验价格及利润。
- 关闭后可点击聊天中的 `Clean up gemstone orders`，或输入 `/v5 bazaar gemstone cleanup`。它只清理关闭时选中或本轮管理过的宝石购买订单，先按宝石品质领取已成交的部分，再撤销剩余数量。

Gemstone Flip 以 NPC 售价估算利润，不自动出售给 NPC。完全成交、超价重挂和清理都使用相同的领取规则。Rough、Flawed 和 Fine 通过 Shift + 左键分批直存 sacks，Flawless 通过普通左键领取并留在物品栏。物品栏空间不足时停止。

游戏内验证应覆盖部分成交、完全成交、分批直存、Flawless 物品栏到账、同名订单、满袋和满背包退出、原地巡检、定时重挂和中途停止后的清理。本仓库不提供自动化测试或独立构建步骤。
