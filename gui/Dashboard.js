import { FontSizes, PADDING, THEME, colorWithAlpha, drawRoundedRectangle, drawRoundedRectangleWithBorder, drawText, getTextWidth, isInside } from './Utils';
import { MacroState } from '../utils/MacroState';
import { TimeUtils } from '../utils/TimeUtils';
import { Utils } from '../utils/Utils';
import { ServerInfo } from '../utils/player/ServerInfo';

const clientStartedAt = Date.now();

const CARD_GAP = 10;
const CARD_PADDING = 12;
const CARD_RADIUS = 10;
const ROW_HEIGHT = 20;
const MODULE_ROW_HEIGHT = 22;
const EMPTY_STATE_HEIGHT = 24;
const HEADER_TO_FIRST_ROW = 24;
const CARD_BOTTOM_PADDING = 4;

const lastModuleLayouts = [];

const normalizeLocation = (value) => {
    if (!value || String(value).trim().length === 0) return 'Unknown';
    return String(value);
};

const getActiveModules = () => {
    const modules = [];

    MacroState.modules.forEach((module, name) => {
        if (!module?.enabled) return;
        modules.push({
            name,
            subcategory: module.subcategory || 'Other',
            isMacro: module.isMacro === true,
        });
    });

    return modules.sort((a, b) => {
        const categorySort = a.subcategory.localeCompare(b.subcategory);
        if (categorySort !== 0) return categorySort;
        return a.name.localeCompare(b.name);
    });
};

const getDebugRows = () => {
    const fps = Client.getFPS();
    const ping = ServerInfo.getPing();
    const tps = ServerInfo.getTPS();

    return [
        { label: 'FPS', value: String(fps), color: getFpsColor(fps) },
        { label: 'Ping', value: `${ping}ms`, color: (0xff000000 | ServerInfo.getPingColor(ping)) >>> 0 },
        { label: 'TPS', value: tps.toFixed(2), color: (0xff000000 | ServerInfo.getTpsColor(tps)) >>> 0 },
        { label: 'Client Uptime', value: TimeUtils.formatUptime(clientStartedAt) },
        { label: 'Area', value: normalizeLocation(Utils.area()) },
        { label: 'Subarea', value: normalizeLocation(Utils.subArea()) },
    ];
};

const getFpsColor = (fps) => {
    if (fps < 20) return 0xffff5555;
    if (fps < 50) return 0xffffaa00;
    if (fps > 100) return 0xff00aa00;
    return 0xff55ff55;
};

const getCardHeight = (rowCount, rowHeight = ROW_HEIGHT) =>
    CARD_PADDING + HEADER_TO_FIRST_ROW + Math.max(rowCount - 1, 0) * rowHeight + CARD_PADDING + CARD_BOTTOM_PADDING;

const drawCard = (title, x, y, width, height) => {
    drawRoundedRectangleWithBorder({
        x,
        y,
        width,
        height,
        radius: CARD_RADIUS,
        color: THEME.BG_COMPONENT,
        borderWidth: 1,
        borderColor: THEME.BORDER,
    });

    drawText(title, x + CARD_PADDING, y + CARD_PADDING + 5, FontSizes.HEADER, THEME.TEXT);
};

const drawDebugCard = (x, y, width, rows, height) => {
    drawCard('Debug Information', x, y, width, height);

    const labelX = x + CARD_PADDING;
    const valueRightX = x + width - CARD_PADDING;
    let rowY = y + CARD_PADDING + HEADER_TO_FIRST_ROW;

    rows.forEach((row) => {
        const value = String(row.value);
        drawText(row.label, labelX, rowY, FontSizes.REGULAR, THEME.TEXT_MUTED);
        drawText(value, valueRightX - getTextWidth(value, FontSizes.REGULAR), rowY, FontSizes.REGULAR, row.color || THEME.TEXT);
        rowY += ROW_HEIGHT;
    });
};

const drawModulesCard = (x, y, width, mouseX, mouseY, modules, height) => {
    lastModuleLayouts.length = 0;
    drawCard('Active Modules', x, y, width, height);

    let rowY = y + CARD_PADDING + HEADER_TO_FIRST_ROW;

    if (modules.length === 0) {
        drawText('No active modules', x + CARD_PADDING, rowY, FontSizes.REGULAR, THEME.TEXT_MUTED);
        return;
    }

    modules.forEach((module) => {
        const meta = module.isMacro ? `${module.subcategory} macro` : module.subcategory;
        const rowHitPaddingY = 1;
        const rowRect = {
            x: x + CARD_PADDING - 4,
            y: rowY - MODULE_ROW_HEIGHT / 2 + rowHitPaddingY,
            width: width - CARD_PADDING * 2 + 8,
            height: MODULE_ROW_HEIGHT - rowHitPaddingY * 2,
        };
        const isHovered = isInside(mouseX, mouseY, rowRect);
        lastModuleLayouts.push({ name: module.name, rect: rowRect });

        if (isHovered) {
            drawRoundedRectangle({ ...rowRect, radius: 6, color: colorWithAlpha(THEME.BG_INSET, 0.7) });
        }

        drawText(module.name, x + CARD_PADDING, rowY, FontSizes.REGULAR, isHovered ? THEME.TEXT_LINK : THEME.TEXT);
        drawText(meta, x + width - CARD_PADDING - getTextWidth(meta, FontSizes.SMALL), rowY, FontSizes.SMALL, THEME.TEXT_MUTED);
        rowY += MODULE_ROW_HEIGHT;
    });
};

export const layoutDashboard = () => {
    const rows = getDebugRows();
    const modules = getActiveModules();
    const debugHeight = getCardHeight(rows.length);
    const modulesHeight = getCardHeight(modules.length || 1, modules.length ? MODULE_ROW_HEIGHT : EMPTY_STATE_HEIGHT);
    const height = PADDING + debugHeight + CARD_GAP + modulesHeight + PADDING;
    return { rows, modules, debugHeight, modulesHeight, height };
};

export const drawDashboard = (panel, panelX, y, mouseX, mouseY, layout) => {
    const x = panelX + PADDING;
    const width = panel.width - PADDING * 2;
    drawDebugCard(x, y, width, layout.rows, layout.debugHeight);
    drawModulesCard(x, y + layout.debugHeight + CARD_GAP, width, mouseX, mouseY, layout.modules, layout.modulesHeight);
};

export const getDashboardModuleAt = (mouseX, mouseY) => {
    const match = lastModuleLayouts.find((layout) => isInside(mouseX, mouseY, layout.rect));
    return match?.name || null;
};
