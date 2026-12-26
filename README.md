# V5 Local Scripts

English | [简体中文](README_zh.md)

An offline version of V5 with all networking features removed, adding and refining several others. Designed to run with [V5Loader-Offline](https://github.com/exhaust-pipe/V5Loader-Offline). No separate build is required, but installation and updates must be performed manually.

For installation instructions, please go to [V5Loader-Offline](https://github.com/exhaust-pipe/V5Loader-Offline)

Update the Loader and scripts together for Vulkan or OpenGL. The GUI reads the PNG icons in `assets/`. After editing an SVG source, export it as a 64 × 64 transparent PNG with the same base name.

## Migrating custom HUDs and menus

Draw menus in `gui.registerDraw((mouseX, mouseY) => { ... })` and HUDs in `renderOverlay`. Remove `NanoVGPIP.draw` and manual frame setup. Use the callback's context for vanilla item rendering, as in [HUD.js](modules/visuals/HUD.js). Keep the context local to that callback.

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

## Original Project Links

- [Original project documentation](https://rdbt.top/docs/getting-started)
- [Original V5Loader repository](https://github.com/V5-Client/V5Loader)
- [Original V5 repository](https://github.com/V5-Client/V5)

The original project's copyright and [GPL-3.0 license](LICENSE) are retained.
