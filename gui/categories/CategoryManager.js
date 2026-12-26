import { BORDER_WIDTH, isInside, PADDING, playClickSound, resetScissor, scissor } from '../Utils';
import { Button } from '../components/Button';
import { Popup } from '../components/Popup';
import { Slider } from '../components/Slider';
import { TextInput } from '../components/TextInput';
import { getComponentLayoutHeight, isComponentVisible, layoutDirectComponents } from '../components/layout';
import { GuiRectangles, GuiState } from '../core/GuiState';
import { animateCategorySelection, handleCategoryClick, handleCategoryScroll, updateCategoryTransitions } from './CategoryEvents';
import { drawCategoryItems, drawDirectComponents, drawOptionsPanel, getCategoryContentY, hasCategoryNav } from './CategoryRenderer';
import { layoutModuleGrid } from './ModuleGrid';
import { SearchBar } from './CategorySearchBar';
import { Categories, getVisibleDirectComponents } from './CategorySystem';
import { MacroState } from '../../utils/MacroState';
import { drawDashboard, getDashboardModuleAt, layoutDashboard } from '../Dashboard';

export const createCategoriesManager = (deps) => {
    let targetRightPanelScrollY = 0;
    let currentRightPanelScrollY = 0;

    let targetOptionsScrollY = 0;
    let currentOptionsScrollY = 0;

    const visibleItems = [];
    let moduleGrid = null;
    let contentHeight = 0;
    let lastQuery = '';
    let pendingDirectComponent = null;
    let pendingModuleComponent = null;
    let autoScrollRightActive = false;
    let autoScrollOptionsActive = false;
    let pendingHighlightComponent = null;
    let lastDrawTime = Date.now();
    const macroToggleButton = new Button(
        '',
        0,
        0,
        'Enable',
        () => {
            const selectedItem = Categories.selectedItem;
            if (!selectedItem) return;

            const module = MacroState.getModule(selectedItem.title);
            if (!module) return;

            const enabledByClick = typeof module.requestToggleFromUser === 'function' ? module.requestToggleFromUser() : false;
            if (module.isMacro && enabledByClick && GuiState.myGui.isOpen()) {
                Client.currentGui.close();
            }
        },
        { showContainer: false }
    );

    const SCROLL_SMOOTHING_FACTOR = 0.25;
    const AUTO_SCROLL_SMOOTHING_FACTOR = 0.06;

    const setRightPanelScrollY = (value) => {
        currentRightPanelScrollY = value;
        targetRightPanelScrollY = value;
    };
    const setTargetRightPanelScrollY = (value) => {
        targetRightPanelScrollY = value;
    };

    const setOptionsScrollY = (value) => {
        currentOptionsScrollY = value;
        targetOptionsScrollY = value;
        Categories.optionsScrollY = value;
    };
    const setTargetOptionsScrollY = (value) => {
        targetOptionsScrollY = value;
    };

    const resetCategoryScroll = () => {
        setRightPanelScrollY(0);
        setOptionsScrollY(0);
    };

    const beginCategorySwap = (targetName) => {
        Categories.optionsReturnCategory = null;
        Categories.previousSelected = Categories.selected;
        Categories.selected = targetName;
        Categories.currentPage = 'categories';
        Categories.selectedItem = null;
        Categories.selectedSubcategory = null;
        Categories.transitionType = 'category-swap';
        Categories.transitionDirection = animateCategorySelection(Categories.previousSelected, targetName);
        Categories.transitionProgress = 0;
        Categories.transitionStart = Date.now();
        playClickSound();
        resetCategoryScroll();
    };

    const beginModuleOptionsSwap = (moduleItem, returnCategory = null) => {
        Categories.transitionType = 'page';
        Categories.transitionDirection = 1;
        Categories.transitionProgress = 0;
        Categories.transitionStart = Date.now();
        Categories.selectedItem = moduleItem;
        Categories.optionsReturnCategory = returnCategory;
        playClickSound();
        setOptionsScrollY(0);
    };

    const getCategoryLayout = (name, panel, query) => {
        const category = Categories.categories.find((c) => c.name === name);
        if (!category) return null;
        const contentY = getCategoryContentY(category, panel);
        if (name === 'Dashboard') {
            const dashboard = layoutDashboard();
            return { category, contentY, dashboard, height: dashboard.height };
        }
        if (category.directComponents) {
            const direct = layoutDirectComponents(getVisibleDirectComponents(name));
            return { category, contentY, direct, height: contentY - panel.y + direct.height };
        }
        moduleGrid = layoutModuleGrid(category, query, panel.width, moduleGrid);
        return { category, contentY, grid: moduleGrid, height: contentY - panel.y + moduleGrid.height + PADDING };
    };

    const getModuleComponentScrollY = (item, component) => {
        if (!item || !item.components) return 0;

        let currentY = 78;
        for (let i = 0; i < item.components.length; i++) {
            const comp = item.components[i];
            if (!isComponentVisible(comp)) continue;
            if (comp === component) {
                return Math.max(0, currentY - 10);
            }

            currentY += getComponentLayoutHeight(comp);
        }

        return 0;
    };

    const getSelectedToggleModule = () => {
        if (!Categories.selectedItem || Categories.selected !== 'Modules') return null;
        const module = MacroState.getModule(Categories.selectedItem.title);
        if (!module) return null;
        return module.showEnabledToggle ? module : null;
    };

    const calculateOptionsContentHeight = () => {
        if (Categories.currentPage === 'options' && Categories.selectedItem) {
            let height = 78 + PADDING;
            const components = Categories.selectedItem.components;
            if (components) {
                components.forEach((component) => {
                    height += getComponentLayoutHeight(component);
                });
            }
            height += PADDING;
            return height;
        }
        return 0;
    };

    const drawPopups = (mouseX, mouseY) => {
        const components = Categories.currentPage === 'categories' ? getVisibleDirectComponents(Categories.selected) : Categories.selectedItem?.components;
        if (!components) return;

        components.forEach((component) => {
            if (isComponentVisible(component) && component instanceof Popup && typeof component.drawOverlay === 'function') {
                component.drawOverlay(mouseX, mouseY);
            }
        });
    };

    const draw = (mouseX, mouseY) => {
        const now = Date.now();
        const elapsedFrames = Math.max(0, now - lastDrawTime) / (1000 / 60);
        lastDrawTime = now;

        if (
            pendingModuleComponent &&
            Categories.currentPage === 'options' &&
            Categories.selectedItem === pendingModuleComponent.item &&
            Categories.transitionDirection === 0
        ) {
            const targetScroll = getModuleComponentScrollY(pendingModuleComponent.item, pendingModuleComponent.component);
            setTargetOptionsScrollY(targetScroll);
            autoScrollOptionsActive = true;
            pendingHighlightComponent = pendingModuleComponent.component;
            pendingModuleComponent = null;
        }

        const query = SearchBar.query.trim().toLowerCase();
        if (query !== lastQuery) {
            if (query && Categories.selected !== 'Modules') beginCategorySwap('Modules');
            else setRightPanelScrollY(0);
            lastQuery = query;
        }

        updateCategoryTransitions();
        const transitionActive = Categories.transitionDirection !== 0;
        const shouldDrawItems = Categories.currentPage === 'categories' || transitionActive;
        const shouldDrawOptions = Categories.currentPage === 'options' || transitionActive;
        const { x, y, width, height } = deps.rectangles.RightPanel;
        const panel = { x, y, width, height };
        const categoryName =
            transitionActive && Categories.transitionType === 'page' && Categories.optionsReturnCategory
                ? Categories.optionsReturnCategory
                : Categories.selected;
        const layout = shouldDrawItems ? getCategoryLayout(categoryName, panel, query) : null;
        if (layout) contentHeight = layout.height;
        if (pendingDirectComponent && layout?.direct && !transitionActive) {
            const row = layout.direct.rows.find((row) => row.component === pendingDirectComponent);
            if (row) {
                setTargetRightPanelScrollY(Math.max(0, row.y - 10));
                autoScrollRightActive = true;
                pendingHighlightComponent = pendingDirectComponent;
            }
            pendingDirectComponent = null;
        }

        const maxScroll = Math.max(0, contentHeight - panel.height + PADDING);

        targetRightPanelScrollY = Math.max(0, Math.min(targetRightPanelScrollY, maxScroll));

        const rightScrollFactor = 1 - Math.pow(1 - (autoScrollRightActive ? AUTO_SCROLL_SMOOTHING_FACTOR : SCROLL_SMOOTHING_FACTOR), elapsedFrames);
        currentRightPanelScrollY += (targetRightPanelScrollY - currentRightPanelScrollY) * rightScrollFactor;
        if (autoScrollRightActive && Math.abs(targetRightPanelScrollY - currentRightPanelScrollY) < 0.5) {
            autoScrollRightActive = false;
            if (pendingHighlightComponent && typeof pendingHighlightComponent.startHighlight === 'function') {
                pendingHighlightComponent.startHighlight();
                pendingHighlightComponent = null;
            }
        }

        if (shouldDrawOptions) {
            const optionsContentHeight = calculateOptionsContentHeight();
            const maxOptionsScroll = Math.max(0, optionsContentHeight - panel.height);
            targetOptionsScrollY = Math.max(0, Math.min(targetOptionsScrollY, maxOptionsScroll));
            const optionsScrollFactor = 1 - Math.pow(1 - (autoScrollOptionsActive ? AUTO_SCROLL_SMOOTHING_FACTOR : SCROLL_SMOOTHING_FACTOR), elapsedFrames);
            currentOptionsScrollY += (targetOptionsScrollY - currentOptionsScrollY) * optionsScrollFactor;
            if (autoScrollOptionsActive && Math.abs(targetOptionsScrollY - currentOptionsScrollY) < 0.5) {
                autoScrollOptionsActive = false;
                if (pendingHighlightComponent && typeof pendingHighlightComponent.startHighlight === 'function') {
                    pendingHighlightComponent.startHighlight();
                    pendingHighlightComponent = null;
                }
            }
            Categories.optionsScrollY = currentOptionsScrollY;
        }

        const top = layout && !transitionActive && hasCategoryNav(layout.category) ? layout.contentY : panel.y;
        const isMouseInsidePanel = mouseY >= top && isInside(mouseX, mouseY, panel);
        const contentMouseX = isMouseInsidePanel ? mouseX : NaN;
        const contentMouseY = isMouseInsidePanel ? mouseY : NaN;
        scissor(panel.x, top - BORDER_WIDTH, panel.width, panel.y + panel.height - top + BORDER_WIDTH);

        visibleItems.length = 0;
        if (layout) {
            const drawSingleCategory = (page, panelX) => {
                if (!page) return;
                const y = page.contentY - currentRightPanelScrollY;
                if (page.dashboard) {
                    drawDashboard(panel, panelX, y, contentMouseX, contentMouseY, page.dashboard);
                } else if (page.direct) {
                    drawDirectComponents(panel, panelX, y, top, contentMouseX, contentMouseY, page.direct);
                } else {
                    drawCategoryItems(panel, panelX, y, top, contentMouseX, contentMouseY, page.grid, visibleItems);
                }
            };

            if (transitionActive && Categories.transitionType === 'category-swap' && Categories.previousSelected) {
                const distance = panel.width * Categories.transitionDirection;
                drawSingleCategory(layout, panel.x + distance * (1 - Categories.transitionProgress));
                const outgoing = getCategoryLayout(Categories.previousSelected, panel, query);
                drawSingleCategory(outgoing, panel.x - distance * Categories.transitionProgress);
            } else {
                let panelX = panel.x;
                if (transitionActive && Categories.transitionType === 'page') {
                    if (Categories.transitionDirection === 1) panelX -= panel.width * Categories.transitionProgress;
                    else if (Categories.transitionDirection === -1) panelX -= panel.width * (1 - Categories.transitionProgress);
                }
                drawSingleCategory(layout, panelX);
            }
        }

        const toggleModule = getSelectedToggleModule();
        if (toggleModule) {
            macroToggleButton.setButtonText(toggleModule.enabled ? 'Disable' : 'Enable');
        }

        if (shouldDrawOptions) drawOptionsPanel(panel, contentMouseX, contentMouseY, toggleModule ? macroToggleButton : null);
        resetScissor();
    };

    const handleClick = (mouseX, mouseY) => {
        const finishedTextInput = TextInput.handleGlobalClick(mouseX, mouseY);
        const finishedSlider = Slider.handleGlobalClick(mouseX, mouseY);
        if (finishedTextInput || finishedSlider) return;

        const panel = deps.rectangles.RightPanel;
        const components = Categories.currentPage === 'categories' ? getVisibleDirectComponents(Categories.selected) : Categories.selectedItem?.components;
        const openPopup = components?.find((component) => component instanceof Popup && component.isOpen);
        if (openPopup && typeof openPopup.handleOverlayClick === 'function' && openPopup.handleOverlayClick(mouseX, mouseY)) {
            return;
        }

        const shouldHandleSearch = Categories.currentPage === 'categories' && Categories.transitionDirection === 0;
        const searchY = GuiRectangles.LeftPanel.y + PADDING;
        if (shouldHandleSearch && SearchBar.handleClick(mouseX, mouseY, GuiRectangles.ModuleSearch, searchY)) {
            resetCategoryScroll();
            return;
        }

        const toggleModule = getSelectedToggleModule();
        if (toggleModule && macroToggleButton.handleClick(mouseX, mouseY)) {
            return;
        }

        if (
            Categories.selected === 'Dashboard' &&
            Categories.currentPage === 'categories' &&
            Categories.transitionDirection === 0 &&
            isInside(mouseX, mouseY, panel)
        ) {
            const moduleName = getDashboardModuleAt(mouseX, mouseY);
            const moduleItem = moduleName ? Categories.findItem('Modules', moduleName) : null;
            if (moduleItem) {
                Categories.previousSelected = Categories.selected;
                animateCategorySelection(Categories.previousSelected, 'Modules');
                Categories.selected = 'Modules';
                Categories.currentPage = 'categories';
                Categories.selectedSubcategory = null;
                beginModuleOptionsSwap(moduleItem, 'Dashboard');
                return;
            }
        }

        if (
            shouldHandleSearch &&
            Categories.selected === 'Modules' &&
            moduleGrid &&
            mouseY >= getCategoryContentY(moduleGrid.category, panel) &&
            isInside(mouseX, mouseY, panel)
        ) {
            const item = visibleItems.find(({ rect }) => isInside(mouseX, mouseY, rect))?.item;
            if (item?.type === 'direct-component' || item?.type === 'theme-component') {
                pendingDirectComponent = item.component;
                beginCategorySwap(item.type === 'direct-component' ? 'Settings' : 'Theme');
                return;
            }
            if (item) {
                if (item.type === 'module-component') pendingModuleComponent = { item: item.parentItem, component: item.component };
                beginModuleOptionsSwap(item.parentItem || item);
                return;
            }
        }

        handleCategoryClick(mouseX, mouseY, panel, currentRightPanelScrollY, beginCategorySwap, resetCategoryScroll);
    };

    const handleScroll = (mouseX, mouseY, dir) => {
        autoScrollRightActive = false;
        autoScrollOptionsActive = false;
        handleCategoryScroll(
            mouseX,
            mouseY,
            dir,
            deps.rectangles.RightPanel,
            contentHeight,
            currentRightPanelScrollY,
            setTargetRightPanelScrollY,
            currentOptionsScrollY,
            setTargetOptionsScrollY,
            calculateOptionsContentHeight()
        );
    };

    const handleMouseDrag = (mouseX, mouseY) => {
        const components = Categories.currentPage === 'categories' ? getVisibleDirectComponents(Categories.selected) : Categories.selectedItem?.components;
        components?.forEach((c) => {
            if (typeof c.handleMouseDrag === 'function') {
                c.handleMouseDrag(mouseX, mouseY);
            }
        });
    };

    const handleMouseRelease = () => {
        const components = Categories.currentPage === 'categories' ? getVisibleDirectComponents(Categories.selected) : Categories.selectedItem?.components;
        components?.forEach((c) => {
            if (typeof c.handleMouseRelease === 'function') c.handleMouseRelease();
        });
    };

    return {
        draw,
        drawPopups,
        handleClick,
        handleScroll,
        handleMouseDrag,
        handleMouseRelease,
        resetScroll: resetCategoryScroll,
        getRightPanelScrollY: () => currentRightPanelScrollY,
        setRightPanelScrollY: (v) => setRightPanelScrollY(v),
    };
};

export const categoryManager = createCategoriesManager({
    rectangles: GuiRectangles,
});
