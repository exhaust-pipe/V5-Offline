import { Button } from './Button';
import { ColorPicker } from './ColorPicker';
import { MultiToggle } from './Dropdown';
import { Separator } from './Separator';
import { PADDING } from '../Utils';

const SEPARATOR_HEIGHT = 16;
const COMPONENT_HEIGHT = 26;
const BUTTON_ONLY_HEIGHT = 24;
const DIRECT_SECTION_GAP = 8;
const DIRECT_SECTION_HEADER_HEIGHT = 26;
const DIRECT_SECTION_PADDING = 8;

export const isComponentVisible = (component) => component.visible !== false;

const getComponentExpansionHeight = (component, useExpandedHeightWhenStatic = false) => {
    if (!(component instanceof MultiToggle || component instanceof ColorPicker) || typeof component.getExpandedHeight !== 'function') {
        return 0;
    }
    if (component.animationProgress === 0) return 0;
    if (component.animationProgress !== undefined) {
        return component.getExpandedHeight() * component.animationProgress;
    }
    return useExpandedHeightWhenStatic ? component.getExpandedHeight() : 0;
};

export const getComponentLayoutHeight = (component, useExpandedHeightWhenStatic = false) => {
    if (!isComponentVisible(component)) return 0;
    if (component instanceof Separator) return SEPARATOR_HEIGHT;
    const baseHeight =
        component.layoutHeight || (component instanceof Button && component.title === component.buttonText ? BUTTON_ONLY_HEIGHT : COMPONENT_HEIGHT);
    return baseHeight + getComponentExpansionHeight(component, useExpandedHeightWhenStatic);
};

export const getComponentHitRect = (panel, y, height, padding) => ({
    x: panel.x + padding + DIRECT_SECTION_PADDING,
    y,
    width: panel.width - 2 * (padding + DIRECT_SECTION_PADDING),
    height,
});

export const getDirectComponentX = (panel, panelX = panel.x) => panelX + PADDING + DIRECT_SECTION_PADDING;

export const getDirectComponentPanelWidth = (panel) => panel.width - DIRECT_SECTION_PADDING * 2;

export const getVisibleRowRange = (rows, top, bottom) => {
    let first = 0;
    let last = rows.length - 1;
    while (first <= last) {
        const middle = (first + last) >> 1;
        if (rows[middle].y + rows[middle].height < top) first = middle + 1;
        else last = middle - 1;
    }
    last = rows.length - 1;
    let low = first;
    while (low <= last) {
        const middle = (low + last) >> 1;
        if (rows[middle].y <= bottom) low = middle + 1;
        else last = middle - 1;
    }
    return [first, last];
};

const rebaseDirectLayout = (cache, startY) => {
    const previousBaseY = cache.baseY || 0;
    const delta = startY - previousBaseY;
    if (delta !== 0) {
        cache.rows.forEach((row) => {
            row.y += delta;
        });
        cache.sections.forEach((section) => {
            section.y += delta;
        });
    }
    cache.baseY = startY;
    return cache;
};

export const layoutDirectComponents = (components, startY = 0, useExpandedHeightWhenStatic = false) => {
    let cache = components._directLayoutCache;
    if (!cache) {
        cache = { revision: -1, expanded: useExpandedHeightWhenStatic, visible: [], rows: [], sections: [], sectionByName: new Map() };
        Object.defineProperty(components, '_directLayoutCache', { value: cache, writable: true });
    }
    let visibleCount = 0;
    let same = cache.expanded === useExpandedHeightWhenStatic && cache.visible.length <= components.length;
    for (const component of components) {
        if (!isComponentVisible(component)) continue;
        if (cache.visible[visibleCount] !== component) same = false;
        visibleCount++;
    }
    if (!same || cache.visible.length !== visibleCount) {
        const visible = [];
        for (const component of components) if (isComponentVisible(component)) visible.push(component);
        cache.visible = visible;
        cache.rows = visible.map((component) => ({ component, y: 0, height: 0 }));
        cache.sections = [];
        cache.sectionByName.clear();
        cache.revision++;
        cache.expanded = useExpandedHeightWhenStatic;
        cache.ready = false;
        cache.baseY = 0;
    }
    const rows = cache.rows;
    const sections = cache.sections;
    if (cache.ready && rows.every((row) => row.height === getComponentLayoutHeight(row.component, useExpandedHeightWhenStatic))) {
        return rebaseDirectLayout(cache, startY);
    }
    sections.length = 0;
    cache.baseY = 0;
    let y = 0;
    let currentSection = null;
    let section = null;

    const closeSection = () => {
        if (!section) return;
        y += DIRECT_SECTION_PADDING;
        section.height = y - section.y;
    };

    rows.forEach((row, index) => {
        const component = row.component;
        if (component.sectionName && component.sectionName !== currentSection) {
            closeSection();
            currentSection = component.sectionName;
            if (index > 0) y += DIRECT_SECTION_GAP;
            section = cache.sectionByName.get(currentSection) || { name: currentSection, y: 0, height: 0, separator: null };
            cache.sectionByName.set(currentSection, section);
            section.y = y;
            section.height = 0;
            sections.push(section);
            y += DIRECT_SECTION_HEADER_HEIGHT;
        }

        const height = getComponentLayoutHeight(component, useExpandedHeightWhenStatic);
        row.y = y;
        row.height = height;
        y += height;
    });

    closeSection();
    cache.height = y;
    cache.ready = true;
    return rebaseDirectLayout(cache, startY);
};
