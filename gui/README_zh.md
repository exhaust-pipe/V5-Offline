# 界面渲染

[English](README.md) | 简体中文

使用 Vulkan 或 OpenGL 时，请同时更新 Loader 和配套脚本。界面读取 [`assets/`](../assets/) 下的 PNG 图标。修改 SVG 源文件后，请导出同名的 64 × 64 透明 PNG。

## 迁移自定义 HUD 和菜单

菜单在 `gui.registerDraw((mouseX, mouseY) => { ... })` 中绘制，HUD 在 `renderOverlay` 中绘制。移除 `NanoVGPIP.draw` 和手动开始、结束帧的代码。绘制原版物品时，直接使用本次回调传入的上下文，避免跨帧保存。可参考 [HUD.js](../modules/visuals/HUD.js)。

```js
register('renderOverlay', (context) => {
    Render2D.pushScissor(8, 8, 120, 24);
    try {
        Render2D.drawRect(8, 8, 120, 24, 0x99000000 | 0);
    } finally {
        Render2D.popScissor();
    }
});
```

二维变换用 `Render2D.save()` 和 `Render2D.restore()` 替换 `UMatrixStack`。`Render2D.drawImage` 接受本地 PNG 路径或 `Image` 对象。旧的 `.svg` 路径会读取同名 PNG。`NVG` 别名会把常规绘图调用转给 `Render2D`。直接导入 NanoVG、Essential 或 OpenGL，或使用原始纹理 ID 的脚本仍需修改。
