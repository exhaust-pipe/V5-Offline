import {
    BORDER_WIDTH,
    CATEGORY_HEIGHT,
    CATEGORY_PADDING,
    FontSizes,
    ITEM_SPACING,
    PADDING,
    SUBCATEGORY_BUTTON_SPACING,
    THEME,
    colorWithAlpha,
    drawCenteredText,
    drawImage,
    drawRoundedRectangle,
    drawRoundedRectangleVaried,
    drawRoundedRectangleWithBorder,
    drawText,
    clamp,
    easeInOutQuad,
    easeOutCubic,
    getTextWidth,
    isInside,
    resetScissor,
    scissor,
    wrapTitle,
} from '../Utils';
import { Popup } from '../components/Popup';
import { Separator } from '../components/Separator';
import { getComponentLayoutHeight, getDirectComponentPanelWidth, getDirectComponentX, isComponentVisible, getVisibleRowRange } from '../components/layout';
import { GuiRectangles } from '../core/GuiState';
import { setTooltip } from '../core/GuiTooltip';
import { Categories } from './CategorySystem';
import { globalAssetsDir } from '../../utils/Constants';

const ASSETS_PATH = globalAssetsDir.getPath() + '/';
const MODULE_ICON_PATH = ASSETS_PATH + 'folder.png';
const THEME_ICON_PATH = ASSETS_PATH + 'colorpalette.png';
const SETTINGS_ICON_PATH = ASSETS_PATH + 'settings.png';
const DASHBOARD_ICON_PATH = ASSETS_PATH + 'dashboard.png';
const EDIT_ICON_PATH = ASSETS_PATH + 'edit.png';
const SCRIPT_VERSION = JSON.parse(FileLib.read('V5', 'metadata.json')).version;

export const getModuleBorderColor = (moduleType) =>
    moduleType === 'developer' ? colorWithAlpha(THEME.NOTIF_WARNING, 0.75) : moduleType === 'user' ? colorWithAlpha(THEME.NOTIF_ERROR, 0.75) : null;

export const getCategoryRect = (index) => {
    const visibleCategories = Categories.getVisibleCategories();
    const safeIndex = Math.max(0, Math.min(index, visibleCategories.length - 1));
    const menuHeight = visibleCategories.length * (CATEGORY_HEIGHT + CATEGORY_PADDING) - CATEGORY_PADDING;
    return {
        x: GuiRectangles.LeftPanel.x + 4,
        y: GuiRectangles.LeftPanel.y + Math.max(14, (GuiRectangles.LeftPanel.height - menuHeight) / 2) + safeIndex * (CATEGORY_HEIGHT + CATEGORY_PADDING),
        width: GuiRectangles.LeftPanel.width - 8,
        height: CATEGORY_HEIGHT,
    };
};

export const getClientSettingsRect = () => {
    const leftPanel = GuiRectangles.LeftPanel;
    const pfpSize = 20;
    return {
        x: leftPanel.x + (leftPanel.width - pfpSize) / 2,
        y: leftPanel.y + leftPanel.height - pfpSize - PADDING * 2,
        width: pfpSize,
        height: pfpSize,
    };
};

export const getModuleNavRect = (xOffset = 0, padding = PADDING) => {
    const panel = GuiRectangles.RightPanel;
    return { x: panel.x + padding + xOffset, y: 4, width: panel.width - padding * 2, height: 26 };
};

export const drawModuleNavBackground = (xOffset = 0, padding = PADDING) => {
    drawRoundedRectangleWithBorder({
        ...getModuleNavRect(xOffset, padding),
        radius: 8,
        color: THEME.BG_COMPONENT,
        borderWidth: 1,
        borderColor: THEME.BORDER,
    });
};

export const hasCategoryNav = (category) => !!category && category.subcategories.length > 0;

export const getCategoryContentY = (category, panel) => {
    if (!hasCategoryNav(category)) return category?.name === 'Dashboard' ? panel.y : panel.y + PADDING;
    const nav = getModuleNavRect();
    return nav.y + nav.height + 16;
};

export const getModuleNavButtons = (category, nav) => {
    let x = nav.x + 4;
    return ['All', ...category.subcategories].map((name) => {
        const width = getTextWidth(name, FontSizes.MEDIUM) + 16;
        const button = { name, x, y: nav.y + 1, width, height: nav.height - 2 };
        x += width + SUBCATEGORY_BUTTON_SPACING;
        return button;
    });
};

const updateModuleNavScroll = (category, state, buttons, navX, viewportWidth) => {
    const selected = buttons.find((button) => button.name === state.selectedSubcategory) || buttons[0];
    const last = buttons[buttons.length - 1];
    const maxScroll = Math.max(0, last.x + last.width + 4 - (navX + viewportWidth));
    const target = clamp(selected.x + selected.width / 2 - (navX + viewportWidth / 2), 0, maxScroll);
    const now = Date.now();
    if (state.subcatScrollCategory !== category.name) {
        state.subcatScrollCategory = category.name;
        state.subcatScrollX = target;
        state.subcatScrollUpdatedAt = now;
        return target;
    }
    const elapsed = now - state.subcatScrollUpdatedAt;
    state.subcatScrollUpdatedAt = now;
    state.subcatScrollX += (target - state.subcatScrollX) * Math.min(1, elapsed / 150);
    return state.subcatScrollX;
};

export const drawSubcategoryButtons = (catObj, mouseX, mouseY, xOffset = 0, drawBackground = true, state = Categories, padding = PADDING, rightInset = 0) => {
    const cat = state;
    const navRect = getModuleNavRect(xOffset, padding);
    const viewportWidth = Math.max(0, navRect.width - rightInset);
    const buttons = getModuleNavButtons(catObj, navRect);
    const scrollX = xOffset === 0 ? updateModuleNavScroll(catObj, state, buttons, navRect.x, viewportWidth) : state.subcatScrollX;

    if (cat.animationRect && xOffset === 0) {
        const elapsed = Date.now() - cat.subcatTransitionStart;
        const rawProgress = Math.min(1, elapsed / cat.subcatAnimationDuration);
        cat.subcatTransitionProgress = easeInOutQuad(rawProgress);
        const p = cat.subcatTransitionProgress;

        cat.animationRect.x = cat.animationRect.startX + (cat.animationRect.endX - cat.animationRect.startX) * p;
        cat.animationRect.width = cat.animationRect.startWidth + (cat.animationRect.endWidth - cat.animationRect.startWidth) * p;
        cat.animationRect.y = cat.animationRect.startY + (cat.animationRect.endY - cat.animationRect.startY) * p;
        cat.animationRect.height = cat.animationRect.startHeight + (cat.animationRect.endHeight - cat.animationRect.startHeight) * p;
        if (rawProgress >= 1) cat.animationRect = null;
    }

    if (drawBackground) drawModuleNavBackground(xOffset, padding);
    if (rightInset) {
        Render2D.pushScissor(navRect.x, navRect.y, viewportWidth, navRect.height);
    }

    const drawSelectedButton = (rect, color = THEME.ACCENT_DIM) => {
        drawRoundedRectangle({
            x: rect.x,
            y: rect.y + 2.5,
            width: rect.width,
            height: rect.height - 5,
            radius: 8,
            color,
        });
    };

    if (cat.animationRect) {
        drawSelectedButton({ ...cat.animationRect, x: cat.animationRect.x + xOffset - scrollX });
    }

    buttons.forEach((rawButtonRect) => {
        const subcat = rawButtonRect.name;
        const buttonRect = { ...rawButtonRect, x: rawButtonRect.x - scrollX };
        const isSelected = (cat.selectedSubcategory === subcat || (!cat.selectedSubcategory && subcat === 'All')) && !cat.animationRect;
        const isHovered =
            isInside(mouseX, mouseY, buttonRect) &&
            (!rightInset || isInside(mouseX, mouseY, { x: navRect.x, y: navRect.y, width: viewportWidth, height: navRect.height })) &&
            !cat.isHoverBlocked;

        const hoverKey = `subcat_${subcat}`;
        if (!cat.hoverStates[hoverKey]) {
            cat.hoverStates[hoverKey] = { progress: 0, lastUpdate: Date.now() };
        }
        const state = cat.hoverStates[hoverKey];
        const now = Date.now();
        const delta = (now - state.lastUpdate) / 150;
        state.lastUpdate = now;

        if (isHovered) state.progress = Math.min(1, state.progress + delta);
        else state.progress = Math.max(0, state.progress - delta);

        if (isSelected) cat.selectedSubcategoryButton = rawButtonRect;

        if (!cat.animationRect) {
            if (isSelected) {
                drawSelectedButton(buttonRect);
            } else if (state.progress > 0) {
                drawSelectedButton(buttonRect, colorWithAlpha(THEME.ACCENT_DIM, state.progress));
            }
        }

        const textColor = isSelected ? THEME.TEXT : THEME.TEXT_MUTED;
        drawText(subcat, buttonRect.x + 8, buttonRect.y + buttonRect.height / 2, FontSizes.MEDIUM, textColor);
    });
    if (rightInset) Render2D.popScissor();
};

const drawPanelComponent = (component, x, y, width, rowHeight, panel, top, mouseX, mouseY) => {
    const resized = component.optionPanelWidth !== width;
    component.x = x;
    component.y = y;
    component.optionPanelWidth = width;
    component.optionPanelHeight = panel.height;

    // Sliders measure wrapped titles on resize. Active controls also update input and animation state in draw().
    const outside = y > panel.y + panel.height + BORDER_WIDTH || (y < top && y + (rowHeight ?? getComponentLayoutHeight(component)) < top - BORDER_WIDTH);
    if (outside && !resized && !component.animStart && !component.expanded && !component.isTyping && !component.dragging) return;

    if (component instanceof Popup) component.drawButton(mouseX, mouseY);
    else if (typeof component.draw === 'function') component.draw(mouseX, mouseY);
};

export const drawDirectComponents = (panel, panelX, yOffset, top, mouseX, mouseY, layout) => {
    for (const section of layout.sections) {
        const y = yOffset + section.y;
        if (y + 22 < top || y > panel.y + panel.height) continue;
        if (!section.separator) section.separator = new Separator(section.name, true);
        const separator = section.separator;
        separator.x = panelX + PADDING;
        separator.y = y;
        separator.optionPanelWidth = panel.width;
        separator.draw(mouseX, mouseY);
    }

    const x = getDirectComponentX(panel, panelX);
    const width = getDirectComponentPanelWidth(panel);
    for (const row of layout.rows) {
        drawPanelComponent(row.component, x, yOffset + row.y, width, row.height, panel, top, mouseX, mouseY);
    }
};

export const drawOptionsPanel = (panel, mouseX, mouseY, macroToggleButton = null) => {
    const selectedItem = Categories.selectedItem;
    if (!selectedItem) return;

    let optionPanelX = panel.x;
    if (Categories.transitionDirection === 1) optionPanelX += panel.width * (1 - Categories.transitionProgress);
    else if (Categories.transitionDirection === -1) optionPanelX += panel.width * Categories.transitionProgress;

    const optionX = optionPanelX + PADDING;
    const optionY = panel.y + PADDING;
    const scrollY = Categories.optionsScrollY;

    const backButtonText = 'Back';
    const backButtonX = optionX;
    const backButtonY = optionY + 12;
    const drawnBackY = backButtonY - scrollY;
    const isBackHovered = isInside(mouseX, mouseY, { x: backButtonX, y: drawnBackY, width: getTextWidth(backButtonText, FontSizes.SMALL), height: 10 });

    drawText(backButtonText, backButtonX, drawnBackY + 5, FontSizes.SMALL, isBackHovered ? THEME.TEXT : THEME.TEXT_LINK);
    const drawnTitleY = optionY + 36 - scrollY;
    drawText(selectedItem.title, backButtonX, drawnTitleY + 7, FontSizes.HEADER, THEME.TEXT);
    const drawnDescY = optionY + 52 - scrollY;
    drawText(selectedItem.description, backButtonX, drawnDescY + 5, FontSizes.SMALL, THEME.TEXT_MUTED);

    if (macroToggleButton) {
        const buttonTextWidth = getTextWidth(macroToggleButton.buttonText || 'Enable', FontSizes.REGULAR);
        const buttonWidth = Math.max(64, buttonTextWidth + 20);
        const titleCenterY = drawnTitleY + 7;

        macroToggleButton.x = optionPanelX + panel.width - PADDING - buttonWidth - 10;
        macroToggleButton.y = titleCenterY - 11;
        macroToggleButton.optionPanelWidth = buttonWidth;
        macroToggleButton.optionPanelHeight = panel.height;
        macroToggleButton.draw(mouseX, mouseY);
    }

    const dividerY = optionY + 66 - scrollY;
    drawRoundedRectangle({ x: backButtonX, y: dividerY, width: panel.width - PADDING * 2, height: 1, radius: 1, color: THEME.BG_INSET });

    let drawnCompY = optionY + 78 - scrollY;
    for (const component of selectedItem.components) {
        if (!isComponentVisible(component)) continue;
        drawPanelComponent(component, optionX, drawnCompY, panel.width, null, panel, panel.y, mouseX, mouseY);
        drawnCompY += getComponentLayoutHeight(component);
    }
};

export const drawLeftPanelBackgrounds = (mouseX, mouseY) => {
    const leftPanel = GuiRectangles.LeftPanel;
    const pfpRect = getClientSettingsRect();
    const pfpY = pfpRect.y;
    const editIconSize = 14;
    const editIconX = leftPanel.x + (leftPanel.width - editIconSize) / 2;
    const editIconY = pfpY - editIconSize - 8;
    const editButtonRect = { x: editIconX - 4, y: editIconY - 4, width: editIconSize + 8, height: editIconSize + 8, radius: 4 };
    const displaySelectedCategory =
        Categories.transitionType === 'page' && Categories.transitionDirection === -1 && Categories.optionsReturnCategory
            ? Categories.optionsReturnCategory
            : Categories.selected;

    if (Categories.catAnimationRect) {
        const elapsed = Date.now() - Categories.catTransitionStart;
        const rawProgress = Math.min(1, elapsed / Categories.catAnimationDuration);
        const catAnimProgress = easeInOutQuad(rawProgress);
        const rect = Categories.catAnimationRect;
        rect.x = rect.startX + (rect.endX - rect.startX) * catAnimProgress;
        rect.y = rect.startY + (rect.endY - rect.startY) * catAnimProgress;
        if (rect.startRadius !== undefined && rect.endRadius !== undefined) {
            rect.radius = rect.startRadius + (rect.endRadius - rect.startRadius) * catAnimProgress;
        }
        if (rawProgress >= 1) Categories.catAnimationRect = null;
    }

    const allCategoryItems = [
        ...Categories.getVisibleCategories().map((c, i) => ({ name: c.name, rect: getCategoryRect(i) })),
        {
            name: 'Client',
            rect: { x: pfpRect.x - 2, y: pfpRect.y - 2, width: pfpRect.width + 4, height: pfpRect.height + 4, radius: 16 },
        },
        { name: 'Edit', rect: editButtonRect },
    ];

    const drawHoverHighlight = (rect, color, itemName) => {
        const isSelectionWipingThisItem = Categories.catAnimationRect && itemName === Categories.selected;
        if (!isSelectionWipingThisItem) {
            drawRoundedRectangle({ ...rect, color });
            return;
        }

        const wipeRect = Categories.catAnimationRect;
        const overlapX = Math.max(rect.x, wipeRect.x);
        const overlapRight = Math.min(rect.x + rect.width, wipeRect.x + wipeRect.width);
        if (overlapRight <= overlapX) {
            drawRoundedRectangle({ ...rect, color });
            return;
        }

        if (Categories.transitionDirection >= 0) {
            const wipeBottom = wipeRect.y + wipeRect.height;
            const hasHit = wipeBottom > rect.y;
            if (!hasHit) {
                drawRoundedRectangle({ ...rect, color });
                return;
            }
            const penetration = Math.min(rect.height, Math.max(0, wipeBottom - rect.y));
            const visibleStartY = Math.max(rect.y, Math.min(rect.y + rect.height, wipeBottom));
            const visibleHeight = rect.y + rect.height - visibleStartY;
            if (visibleHeight <= 0) return;
            scissor(rect.x, visibleStartY, rect.width, visibleHeight);
            const r = rect.radius || 0;
            const liveTopRadius = Math.max(0, r - penetration);
            drawRoundedRectangleVaried({ ...rect, tl: liveTopRadius, tr: liveTopRadius, br: r, bl: r, color });
            resetScissor();
            return;
        }

        const wipeTop = wipeRect.y;
        const hasHit = wipeTop < rect.y + rect.height;
        if (!hasHit) {
            drawRoundedRectangle({ ...rect, color });
            return;
        }
        const penetration = Math.min(rect.height, Math.max(0, rect.y + rect.height - wipeTop));
        const visibleEndY = Math.max(rect.y, Math.min(rect.y + rect.height, wipeTop));
        const visibleHeight = visibleEndY - rect.y;
        if (visibleHeight <= 0) return;
        scissor(rect.x, rect.y, rect.width, visibleHeight);
        const r = rect.radius || 0;
        const liveBottomRadius = Math.max(0, r - penetration);
        drawRoundedRectangleVaried({ ...rect, tl: r, tr: r, br: liveBottomRadius, bl: liveBottomRadius, color });
        resetScissor();
    };

    allCategoryItems.forEach((item) => {
        const isHovered = isInside(mouseX, mouseY, item.rect);
        const name = item.name;

        if (!Categories.hoverStates[name]) {
            Categories.hoverStates[name] = { progress: 0, lastUpdate: Date.now() };
        }

        const state = Categories.hoverStates[name];
        const now = Date.now();
        const delta = (now - state.lastUpdate) / 150;
        state.lastUpdate = now;

        if (isHovered) state.progress = Math.min(1, state.progress + delta);
        else state.progress = Math.max(0, state.progress - delta);

        if (state.progress > 0 && (displaySelectedCategory !== name || Categories.catAnimationRect)) {
            const rect = item.rect;
            const easedProgress = easeOutCubic(state.progress);
            const finalRect =
                name === 'Edit' || name === 'Client' ? { ...item.rect, radius: name === 'Client' ? 16 : item.rect.radius || 8 } : { ...item.rect, radius: 8 };

            drawHoverHighlight(finalRect, colorWithAlpha(THEME.BG_INSET, easedProgress), name);
        }
    });

    // Draw selection after hover so the moving/selected highlight overwrites hover as it arrives.
    if (Categories.catAnimationRect) {
        const rect = Categories.catAnimationRect;
        drawRoundedRectangle({ ...rect, color: THEME.ACCENT_DIM });
        drawRoundedRectangle({ ...rect, color: colorWithAlpha(THEME.ACCENT, 0.16) });
    } else {
        const selectedCat = Categories.getVisibleCategories().find((cat) => cat.name === displaySelectedCategory);
        if (selectedCat) {
            const i = Categories.getVisibleCategories().indexOf(selectedCat);
            const rect = getCategoryRect(i);
            drawRoundedRectangle({ ...rect, radius: 8, color: THEME.ACCENT_DIM });
            drawRoundedRectangle({ ...rect, radius: 8, color: colorWithAlpha(THEME.ACCENT, 0.12) });
        } else if (displaySelectedCategory === 'Client') {
            drawRoundedRectangle({
                x: pfpRect.x - 2,
                y: pfpRect.y - 2,
                width: pfpRect.width + 4,
                height: pfpRect.height + 4,
                radius: 16,
                color: THEME.ACCENT_DIM,
            });
        } else if (displaySelectedCategory === 'Edit') {
            drawRoundedRectangle({ ...editButtonRect, color: THEME.ACCENT_DIM });
        }
    }
};

export const drawLeftPanelIcons = (mouseX, mouseY) => {
    Categories.getVisibleCategories().forEach((cat, i) => {
        const rect = getCategoryRect(i);
        const moduleSize = 14;
        const iconX = rect.x + (rect.width - moduleSize) / 2;
        const iconY = rect.y + 3;
        let iconPath = SETTINGS_ICON_PATH;
        if (cat.name === 'Dashboard') iconPath = DASHBOARD_ICON_PATH;
        else if (cat.name === 'Modules') iconPath = MODULE_ICON_PATH;
        else if (cat.name === 'Theme') iconPath = THEME_ICON_PATH;
        drawImage(iconPath, iconX, iconY, moduleSize, moduleSize);
        drawCenteredText(cat.name, rect.x, rect.width, FontSizes.TINY, THEME.TEXT_MUTED, rect.y + 23);
    });

    const leftPanel = GuiRectangles.LeftPanel;
    const pfpRect = getClientSettingsRect();

    const editIconSize = 14;
    const editIconX = leftPanel.x + (leftPanel.width - editIconSize) / 2;
    const editIconY = pfpRect.y - editIconSize - 8;

    drawImage(EDIT_ICON_PATH, editIconX, editIconY, editIconSize, editIconSize);

    drawCenteredText('Client', pfpRect.x, pfpRect.width, FontSizes.TINY, THEME.TEXT_MUTED, pfpRect.y + 12);
    drawCenteredText(`V${SCRIPT_VERSION}`, pfpRect.x, pfpRect.width, FontSizes.TINY, THEME.TEXT_MUTED, leftPanel.y + leftPanel.height - PADDING);
};

const drawItemBox = (cell, itemX, itemY, itemWidth, itemHeight, mouseX, mouseY, visibleItems, centerText) => {
    const { item } = cell;
    const moduleBorderColor = getModuleBorderColor(item.moduleType);
    const itemRect = {
        x: itemX,
        y: itemY,
        width: itemWidth,
        height: itemHeight,
        radius: 10,
        color: THEME.BG_COMPONENT,
        borderWidth: 1,
        borderColor: moduleBorderColor || THEME.BORDER,
    };
    const isHovered = isInside(mouseX, mouseY, itemRect);
    itemRect.color = isHovered ? THEME.HOVER : THEME.BG_COMPONENT;
    if (isHovered && item.tooltip) setTooltip(item.tooltip);
    drawRoundedRectangleWithBorder(itemRect);
    cell.rect = itemRect;
    visibleItems.push(cell);
    if (item.subtitle) {
        const centerY = itemY + itemHeight / 2;
        drawText(item.title, itemX + 12, centerY - 6, FontSizes.REGULAR, moduleBorderColor || THEME.TEXT);
        drawText(item.subtitle, itemX + 12, centerY + 6, FontSizes.SMALL, THEME.TEXT_MUTED);
    } else {
        if (!cell.lines) cell.lines = wrapTitle(item.title, itemWidth - 16);
        const lines = cell.lines;
        const lineHeight = 12;
        const textY = itemY + itemHeight / 2 - ((lines.length - 1) * lineHeight) / 2;
        lines.forEach((line, index) => {
            const y = textY + index * lineHeight;
            if (centerText) drawCenteredText(line, itemX, itemWidth, FontSizes.REGULAR, THEME.TEXT, y);
            else drawText(line, itemX + 12, y, FontSizes.REGULAR, THEME.TEXT);
        });
    }
};

export const drawCategoryItems = (panel, panelX, yOffset, top, mouseX, mouseY, grid, visibleItems) => {
    if (grid.empty) {
        const emptyHeight = grid.height;
        const emptyX = panelX + PADDING;
        const emptyY = yOffset + 4;
        const emptyWidth = grid.width - PADDING * 2;
        drawRoundedRectangleWithBorder({
            x: emptyX,
            y: emptyY,
            width: emptyWidth,
            height: emptyHeight,
            radius: 10,
            color: THEME.BG_COMPONENT,
            borderWidth: 1,
            borderColor: THEME.BORDER,
        });
        drawCenteredText('No results found', emptyX, emptyWidth, FontSizes.REGULAR, THEME.TEXT, emptyY + 24);
        drawCenteredText('Try a different search term?', emptyX, emptyWidth, FontSizes.SMALL, THEME.TEXT_MUTED, emptyY + 40);
        return;
    }

    const { rows, itemWidth } = grid;
    const [first, last] = getVisibleRowRange(rows, top - yOffset - BORDER_WIDTH, panel.y + panel.height - yOffset + BORDER_WIDTH);
    for (let i = first; i <= last; i++) {
        const row = rows[i];
        const y = yOffset + row.y;
        if (row.separator) {
            row.separator.x = panelX + PADDING;
            row.separator.y = y;
            row.separator.optionPanelWidth = grid.width;
            row.separator.draw(mouseX, mouseY);
            continue;
        }
        let x = panelX + PADDING;
        for (const cell of row.items) {
            drawItemBox(cell, x, y, itemWidth, row.height, mouseX, mouseY, visibleItems, row.centered);
            x += itemWidth + ITEM_SPACING;
        }
    }
};
