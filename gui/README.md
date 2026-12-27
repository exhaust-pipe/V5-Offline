# GUI rendering

English | [简体中文](README_zh.md)

Update the Loader and scripts together for Vulkan or OpenGL. The GUI reads the PNG icons in [`assets/`](../assets/). After editing an SVG source, export it as a 64 × 64 transparent PNG with the same base name.

## Migrating custom HUDs and menus

Draw menus in `gui.registerDraw((mouseX, mouseY) => { ... })` and HUDs in `renderOverlay`. Remove `NanoVGPIP.draw` and manual frame setup. Use the callback's context for vanilla item rendering, as in [HUD.js](../modules/visuals/HUD.js). Keep the context local to that callback.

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

For 2D transforms, replace `UMatrixStack` with `Render2D.save()` and `Render2D.restore()`. Pass local PNG paths or `Image` objects to `Render2D.drawImage`. An old `.svg` path resolves to the corresponding PNG when present. The `NVG` alias forwards ordinary drawing calls to `Render2D`. Scripts that directly import NanoVG, Essential or OpenGL, or pass raw texture IDs, need to be updated.
