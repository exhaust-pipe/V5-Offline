import { ITEM_SPACING, PADDING } from '../Utils';
import { isComponentVisible } from '../components/layout';
import { Separator } from '../components/Separator';
import { Categories } from './CategorySystem';

const searchModules = (category, query, visibility) => {
    const words = query.split(/\s+/).map((word) => new RegExp('\\b' + word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    const matches = (value) => {
        if (!value) return false;
        const text = value.toLowerCase();
        return words.every((word) => word.test(text));
    };
    const matchesComponent = (component, includeSection = false) => {
        if (!matches(component.title) && !matches(component.description) && !(includeSection && matches(component.sectionName))) return false;
        // Hidden matches can become visible without a change to the query.
        const visible = isComponentVisible(component);
        visibility.push({ component, visible });
        return visible;
    };

    const groups = [];
    const moduleSettings = [];
    const categoryMatches = matches(category.name);
    const collectSettings = (item) => {
        item.components.forEach((component) => {
            if (component instanceof Separator || !matchesComponent(component)) return;
            moduleSettings.push({
                type: 'module-component',
                component,
                parentItem: item,
                title: component.title,
                subtitle: 'Module • ' + item.title,
                moduleType: item.moduleType,
                tooltip: component.description,
            });
        });
    };
    for (const group of category.items) {
        if (group.type !== 'separator') {
            collectSettings(group);
            if (categoryMatches || matches(group.title)) groups.push(group);
            continue;
        }
        const groupMatches = categoryMatches || matches(group.title);
        const items = group.items.filter((item) => {
            collectSettings(item);
            return groupMatches || matches(item.title) || matches(item.description);
        });
        if (items.length) groups.push({ type: 'separator', separator: group, items });
    }

    const addResults = (title, items) => {
        if (items.length) groups.push({ type: 'separator', separator: new Separator(title, true), items });
    };
    addResults('Module Settings', moduleSettings);
    const addDirectResults = (name, type) => {
        const items = Categories.getSettingsComponents(name)
            .filter((component) => matchesComponent(component, true))
            .map((component) => ({
                type,
                component,
                title: component.title,
                subtitle: name + ' • ' + (component.sectionName || name),
                tooltip: component.description,
            }));
        addResults(name + ' Results', items);
    };
    addDirectResults('Settings', 'direct-component');
    addDirectResults('Theme', 'theme-component');
    return groups;
};

export const layoutModuleGrid = (category, query, width, previous) => {
    const { selectedSubcategory, contentRevision } = Categories;
    if (
        previous &&
        previous.category === category &&
        previous.query === query &&
        previous.width === width &&
        previous.selectedSubcategory === selectedSubcategory &&
        previous.contentRevision === contentRevision &&
        previous.visibility.every(({ component, visible }) => isComponentVisible(component) === visible)
    )
        return previous;

    const visibility = [];
    const groups = query ? searchModules(category, query, visibility) : category.items;
    const columns = width < 300 ? 1 : 3;
    const itemWidth = (width - PADDING * 2 - ITEM_SPACING * (columns - 1)) / columns;
    const rows = [];
    let height = 0;
    let row;
    const addItem = (item, centered) => {
        if (!row || row.items.length === columns || centered !== row.centered) {
            if (row) height += ITEM_SPACING;
            row = { y: height, height: 40, items: [], centered };
            rows.push(row);
            height += row.height;
        }
        row.items.push({ item });
    };
    for (const group of groups) {
        if (group.type !== 'separator') {
            addItem(group, false);
            continue;
        }
        if (!query && selectedSubcategory !== null && group.title !== selectedSubcategory) continue;
        if (rows.length) height += 12;
        const header = { y: height, height: 22, separator: group.separator || group };
        rows.push(header);
        height += header.height;
        row = null;
        group.items.forEach((item) => addItem(item, true));
    }
    const empty = !!query && rows.length === 0;
    if (empty) height = 64;
    return { category, query, width, selectedSubcategory, contentRevision, visibility, itemWidth, rows, height, empty };
};
