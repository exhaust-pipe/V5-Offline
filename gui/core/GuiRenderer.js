import { categoryManager } from '../categories/CategoryManager';
import { Categories } from '../categories/CategorySystem';
import { SearchBar } from '../categories/CategorySearchBar';
import {
    drawLeftPanelBackgrounds,
    drawLeftPanelIcons,
    drawModuleNavBackground,
    drawSubcategoryButtons,
    getModuleNavRect,
    hasCategoryNav,
} from '../categories/CategoryRenderer';
import { BORDER_WIDTH, PADDING, THEME, drawRect, drawRoundedRectangleWithBorder, resetScissor, scissor } from '../Utils';
import { GuiRectangles, GuiState } from './GuiState';
import { GuiTooltip } from './GuiTooltip';
import { macroToggleGui } from '../MacroToggleGui';

export const drawGUI = (mouseX, mouseY) => {
    GuiState.isOpening = false;

    const targetBackground = GuiRectangles.Background;

    Render2D.save();
    try {
        const guiScale = GuiState.getEffectiveGuiScale();
        Render2D.scale(guiScale, guiScale);

        drawRoundedRectangleWithBorder(targetBackground);
        GuiTooltip.reset();

        if (GuiState.macroToggleOpen) {
            macroToggleGui.draw(mouseX, mouseY);
        } else {
            drawRoundedRectangleWithBorder(GuiRectangles.LeftPanel);
            drawRect({
                x: GuiRectangles.LeftPanel.x + GuiRectangles.LeftPanel.width - BORDER_WIDTH,
                y: GuiRectangles.LeftPanel.y,
                width: BORDER_WIDTH,
                height: GuiRectangles.LeftPanel.height,
                color: THEME.BORDER,
            });
            drawLeftPanelBackgrounds(mouseX, mouseY);
            drawLeftPanelIcons(mouseX, mouseY);

            const panel = GuiRectangles.RightPanel;
            const drawCategoryNav = (category, xOffset, drawBackground = true) => {
                if (hasCategoryNav(category)) drawSubcategoryButtons(category, mouseX, mouseY, xOffset, drawBackground);
            };
            const previousCategory = Categories.categories.find((category) => category.name === Categories.previousSelected);
            const selectedCategory = Categories.categories.find((category) => category.name === Categories.selected);
            const navRect = getModuleNavRect();

            scissor(navRect.x - 1, navRect.y - 1, navRect.width + 2, navRect.height + 2);
            if (Categories.transitionDirection !== 0 && Categories.transitionType === 'category-swap') {
                const bothHaveSubcategories = hasCategoryNav(selectedCategory) && hasCategoryNav(previousCategory);
                if (bothHaveSubcategories) drawModuleNavBackground();
                const distance = panel.width * (1 - Categories.transitionProgress);
                drawCategoryNav(selectedCategory, Categories.transitionDirection === 1 ? distance : -distance, !bothHaveSubcategories);
                drawCategoryNav(
                    previousCategory,
                    Categories.transitionDirection === 1 ? -panel.width * Categories.transitionProgress : panel.width * Categories.transitionProgress,
                    !bothHaveSubcategories
                );
            } else if (Categories.transitionDirection !== 0 && Categories.transitionType === 'page') {
                const xOffset =
                    Categories.transitionDirection === 1 ? -panel.width * Categories.transitionProgress : -panel.width * (1 - Categories.transitionProgress);
                drawCategoryNav(selectedCategory, xOffset);
            } else if (Categories.currentPage === 'categories') {
                drawCategoryNav(selectedCategory, 0);
            }
            resetScissor();
            SearchBar.draw(mouseX, mouseY, GuiRectangles.ModuleSearch, GuiRectangles.LeftPanel.y + PADDING, true);

            categoryManager?.draw(mouseX, mouseY);
            categoryManager?.drawPopups?.(mouseX, mouseY);
        }

        GuiTooltip.update();
        GuiTooltip.draw(mouseX, mouseY);
    } catch (e) {
        console.error(e);
    } finally {
        Render2D.restore();
    }
};
