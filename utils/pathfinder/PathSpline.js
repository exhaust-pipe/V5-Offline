import { BP, Vec3d } from '../Constants';

const MIN_LOOK_POINT_SPACING_SQ = 0.8 ** 2;
const MAX_GAP_DISTANCE = 12;
const OUTWARD_OFFSET_STRENGTH = 1.2;

let lastPath = null;
let cachedLookPoints = [];
let renderedPath = null;
let renderedPoints = [];

export function generateSpline(nodes, tolerance = 10, isFluid = null) {
    if (!nodes || nodes.length < 2) return [];
    const raw = nodes.map((node) => ({ x: node.x ?? node[0], y: node.y ?? node[1], z: node.z ?? node[2] }));
    if (isFluid) {
        for (let i = 0; i < raw.length; i++) {
            if (!isFluid(i)) continue;
            // Keep the approach and landing intact so smoothing cannot skip a narrow entrance.
            for (let j = Math.max(0, i - 7); j <= Math.min(raw.length - 1, i + 3); j++) raw[j].swim = true;
        }
    }
    const simplified = [raw[0]];
    for (let i = 1; i < raw.length - 1; i++) {
        const previous = simplified[simplified.length - 1];
        const point = raw[i];
        if (point.swim || Math.hypot(point.x - previous.x, point.y - previous.y, point.z - previous.z) > tolerance) simplified.push(point);
    }
    simplified.push(raw[raw.length - 1]);

    const path = [];
    for (let i = 0; i < simplified.length - 1; i++) {
        const start = simplified[i];
        const end = simplified[i + 1];
        const dx = end.x - start.x;
        const dy = end.y - start.y;
        const dz = end.z - start.z;
        const swim = start.swim && end.swim;
        const steps = swim ? 4 : Math.ceil(Math.hypot(dx, dy, dz) / 0.4);
        for (let step = 0; step < steps; step++) {
            const t = step / steps;
            const point = { x: start.x + dx * t, y: start.y + dy * t, z: start.z + dz * t };
            if (swim) {
                point.swim = true;
                const corner = t < 0.5 ? i : i + 1;
                const a = simplified[corner - 1];
                const b = simplified[corner];
                const c = simplified[corner + 1];
                // Quadratic B-spline on level stretches only. Keep the exact entry and exit heights.
                if (a?.swim && c?.swim && a.y === b.y && b.y === c.y) {
                    const weight = 0.5 * (t - 0.5) ** 2;
                    point.x += (a.x + c.x - 2 * b.x) * weight;
                    point.z += (a.z + c.z - 2 * b.z) * weight;
                }
            }
            path.push(point);
        }
    }
    path.push(simplified[simplified.length - 1]);
    return path;
}

const isPointInsideBlock = (point) => {
    try {
        const world = World.getWorld();
        if (!world) return false;
        const position = new BP(Math.floor(point.x), Math.floor(point.y), Math.floor(point.z));
        const state = world.getBlockState(position);
        return !!state && !state.getCollisionShape(world, position).isEmpty();
    } catch (e) {
        return false;
    }
};

const adjustLookPoint = (point, node) => {
    if (!isPointInsideBlock(point)) return point;
    const unoffset = { x: node.x, y: point.y, z: node.z };
    if (!isPointInsideBlock(unoffset)) return unoffset;
    const lowered = { x: node.x, y: point.y - 0.5, z: node.z };
    return isPointInsideBlock(lowered) ? unoffset : lowered;
};

const appendLookPoint = (points, point) => {
    const last = points[points.length - 1];
    if (!last) return points.push(point);
    if ((point.x - last.x) ** 2 + (point.z - last.z) ** 2 < MIN_LOOK_POINT_SPACING_SQ) points[points.length - 1] = point;
    else points.push(point);
};

const lookPoint = (point) => {
    const offset = point.swim ? 0.5 : 0;
    return { x: point.x + offset, y: point.y + 2.62, z: point.z + offset };
};

export function createLookPoints(path, minInterval = 1.2, maxInterval = 8) {
    if (!path || path.length < 2) return [];
    if (path === lastPath) return cachedLookPoints;
    lastPath = path;

    const points = [lookPoint(path[0])];
    let lastPlaced = path[0];
    let lastDirection = null;

    for (let i = 1; i < path.length - 1; i++) {
        const current = path[i];
        const distance = Math.hypot(current.x - lastPlaced.x, current.y - lastPlaced.y, current.z - lastPlaced.z);
        if (current.swim) {
            if (distance >= 0.7 || !lastPlaced.swim) {
                points.push(lookPoint(current));
                lastPlaced = current;
                lastDirection = null;
            }
            continue;
        }
        const previous = path[Math.max(0, i - 4)];
        const next = path[Math.min(path.length - 1, i + 4)];
        const before = { x: current.x - previous.x, z: current.z - previous.z };
        const after = { x: next.x - current.x, z: next.z - current.z };
        const beforeLength = Math.hypot(before.x, before.z);
        const afterLength = Math.hypot(after.x, after.z);
        let curvature = 0;
        let offsetX = 0;
        let offsetZ = 0;

        if (beforeLength > 0.05 && afterLength > 0.05) {
            const dot = (before.x * after.x + before.z * after.z) / (beforeLength * afterLength);
            curvature = Math.min(Math.acos(Math.max(-1, Math.min(1, dot))) / (Math.PI / 2.5), 1);
            const direction = before.x * after.z - before.z * after.x > 0 ? 1 : -1;
            const forward = { x: before.x / beforeLength + after.x / afterLength, z: before.z / beforeLength + after.z / afterLength };
            const forwardLength = Math.hypot(forward.x, forward.z);
            if (forwardLength > 0.01) {
                offsetX = -(forward.z / forwardLength) * direction * curvature * OUTWARD_OFFSET_STRENGTH;
                offsetZ = (forward.x / forwardLength) * direction * curvature * OUTWARD_OFFSET_STRENGTH;
            }
        }

        if (distance < maxInterval - curvature * (maxInterval - minInterval)) continue;
        const forward = { x: current.x - lastPlaced.x, z: current.z - lastPlaced.z };
        const forwardLength = Math.hypot(forward.x, forward.z);
        if (lastDirection && forwardLength > 0.1 && distance < MAX_GAP_DISTANCE) {
            const dot = (forward.x * lastDirection.x + forward.z * lastDirection.z) / forwardLength;
            if (dot < 0.4) continue;
        }

        appendLookPoint(points, adjustLookPoint({ x: current.x + offsetX, y: current.y + 2.62, z: current.z + offsetZ }, current));
        lastPlaced = current;
        if (forwardLength > 0.1) lastDirection = { x: forward.x / forwardLength, z: forward.z / forwardLength };
    }

    const end = path[path.length - 1];
    if (end.swim && points.length === 1) points.push(lookPoint(end));
    else appendLookPoint(points, lookPoint(end));
    cachedLookPoints = points;
    return points;
}

export function drawLookPoints(swimTarget = null, hasWater = false) {
    if (!cachedLookPoints.length || !Player.getPlayer()) return;
    const playerX = Player.getX();
    const playerZ = Player.getZ();
    const size = hasWater ? 0.11 : 0.4;
    const positions = cachedLookPoints
        .filter((point) => Math.abs(point.x - playerX) < 64 && Math.abs(point.z - playerZ) < 64)
        .filter(
            (point) => !swimTarget || (Math.hypot(point.x - playerX, point.z - playerZ) > 1 && Math.hypot(point.x - swimTarget.x, point.z - swimTarget.z) > 0.2)
        )
        .map((point) => new Vec3d(point.x, point.y + (hasWater ? -size / 2 : 0.2), point.z));
    Render3D.drawSizedBoxes(positions, size, size, size, new RenderColor(255, 0, 255, 180), true, 1, !hasWater);
    if (swimTarget && Math.hypot(swimTarget.x - playerX, swimTarget.z - playerZ) > 0.45) {
        Render3D.drawSizedBox(new Vec3d(swimTarget.x, swimTarget.y - 0.08, swimTarget.z), 0.16, 0.16, 0.16, new RenderColor(255, 192, 32, 200), true, 1, false);
    }
}

export function drawFloatingSpline(path, depth = true) {
    if (!path || path.length < 2) return;
    if (renderedPath !== path) {
        renderedPoints = path.map((point) => new Vec3d(point.x + 0.5, point.y + 2.62, point.z + 0.5));
        renderedPath = path;
    }
    Render3D.drawLines(renderedPoints, new RenderColor(0, 255, 255, 255), 3, depth);
}

export function clearSplineCache() {
    cachedLookPoints = [];
    lastPath = null;
    renderedPath = null;
    renderedPoints = [];
}

export const Spline = {
    generateSpline,
    createLookPoints,
    drawLookPoints,
    drawFloatingSpline,
    clearCache: clearSplineCache,
};
