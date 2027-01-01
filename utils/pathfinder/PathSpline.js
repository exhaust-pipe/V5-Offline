import { BP, Vec3d } from '../Constants';

const MIN_LOOK_POINT_SPACING_SQ = 0.8 ** 2;
const MAX_GAP_DISTANCE = 12;
const OUTWARD_OFFSET_STRENGTH = 1.2;

let lastPath = null;
let cachedLookPoints = [];
let renderedPath = null;
let renderedPoints = [];

function clearWalkLine(start, end, avoid) {
    const player = Player.getPlayer();
    const world = World.getWorld();
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const steps = Math.ceil(Math.hypot(dx, dz) * 2);
    const body = player.getBoundingBox().move(start.x + 0.5 - player.getX(), start.y + 1 - player.getY(), start.z + 0.5 - player.getZ());
    const sweep = body.expandTowards(-dx / steps, 0, -dz / steps);
    const feet = body.deflate(0.2, 0, 0.2).move(0, -0.1, 0);
    for (let i = 1; i <= steps; i++) {
        const x = (dx * i) / steps;
        const z = (dz * i) / steps;
        if (avoid.length && avoid.some((p) => Math.hypot(start.x + x - p.x, start.z + z - p.z) <= p.radius + 0.5)) return false;
        const crossing = sweep.move(x, 0, z);
        if (!world.noBlockCollision(player, crossing) || world.containsAnyLiquid(crossing) || world.noBlockCollision(player, feet.move(x, 0, z))) return false;
    }
    return true;
}

export function smoothWalkPath(result, avoid) {
    const { path, path_flags: flags, path_flag_bits: bits } = result;
    const fluid = (bits?.[0] ?? 1) | (bits?.[1] ?? 2);
    const nodes = path.slice();
    for (let start = 0; start < path.length - 1; ) {
        const from = path[start];
        let end = start;
        // Grid paths can alternate long runs of straight and diagonal steps within one octant.
        while (end + 1 < path.length) {
            const point = path[end];
            const next = path[end + 1];
            if (next.y !== from.y || (flags[end] | flags[end + 1]) & fluid) break;
            if ((point.x - from.x) * (next.x - point.x) < 0 || (point.z - from.z) * (next.z - point.z) < 0) break;
            if (Math.max(Math.abs(next.x - from.x), Math.abs(next.z - from.z)) !== end + 1 - start) break;
            end++;
        }
        const to = path[end];
        const length = end - start;
        const minor = Math.min(Math.abs(to.x - from.x), Math.abs(to.z - from.z));
        if (minor > 0 && minor < length && clearWalkLine(from, to, avoid)) {
            // Keep the original indices for jump, terrain and recovery tracking.
            for (let i = 1; i < length; i++) {
                nodes[start + i] = { x: from.x + ((to.x - from.x) * i) / length, y: from.y, z: from.z + ((to.z - from.z) * i) / length };
            }
        }
        start = Math.max(start + 1, end);
    }
    return nodes;
}

export function generateSpline(nodes, tolerance = 10) {
    if (!nodes || nodes.length < 2) return [];
    const raw = nodes.map((node) => ({ x: node.x ?? node[0], y: node.y ?? node[1], z: node.z ?? node[2] }));
    const simplified = [raw[0]];
    for (let i = 1; i < raw.length - 1; i++) {
        const previous = simplified[simplified.length - 1];
        const point = raw[i];
        if (Math.hypot(point.x - previous.x, point.y - previous.y, point.z - previous.z) > tolerance) simplified.push(point);
    }
    simplified.push(raw[raw.length - 1]);

    const path = [];
    for (let i = 0; i < simplified.length - 1; i++) {
        const start = simplified[i];
        const end = simplified[i + 1];
        const dx = end.x - start.x;
        const dy = end.y - start.y;
        const dz = end.z - start.z;
        const steps = Math.ceil(Math.hypot(dx, dy, dz) / 0.4);
        for (let step = 0; step < steps; step++) {
            path.push({ x: start.x + (dx * step) / steps, y: start.y + (dy * step) / steps, z: start.z + (dz * step) / steps });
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

const adjustLookPoint = (node, offsetX = 0, offsetZ = 0) => {
    const center = { x: node.x + 0.5, y: node.y + 2.62, z: node.z + 0.5 };
    if (offsetX || offsetZ) {
        const point = { x: center.x + offsetX, y: center.y, z: center.z + offsetZ };
        if (!isPointInsideBlock(point)) return point;
    }
    if (!isPointInsideBlock(center)) return center;
    const lowered = { x: center.x, y: center.y - 0.5, z: center.z };
    return isPointInsideBlock(lowered) ? center : lowered;
};

const appendLookPoint = (points, point) => {
    const last = points[points.length - 1];
    if (!last) return points.push(point);
    if ((point.x - last.x) ** 2 + (point.z - last.z) ** 2 < MIN_LOOK_POINT_SPACING_SQ) points[points.length - 1] = point;
    else points.push(point);
};

export function createLookPoints(path, minInterval = 1.2, maxInterval = 8) {
    if (!path || path.length < 2) return [];
    if (path === lastPath) return cachedLookPoints;
    lastPath = path;

    const points = [adjustLookPoint(path[0])];
    let lastPlaced = path[0];
    let lastDirection = null;

    for (let i = 1; i < path.length - 1; i++) {
        const current = path[i];
        const distance = Math.hypot(current.x - lastPlaced.x, current.y - lastPlaced.y, current.z - lastPlaced.z);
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

        appendLookPoint(points, adjustLookPoint(current, offsetX, offsetZ));
        lastPlaced = current;
        if (forwardLength > 0.1) lastDirection = { x: forward.x / forwardLength, z: forward.z / forwardLength };
    }

    appendLookPoint(points, adjustLookPoint(path[path.length - 1]));
    cachedLookPoints = points;
    return points;
}

export function drawLookPoints() {
    if (!cachedLookPoints.length || !Player.getPlayer()) return;
    const playerX = Player.getX();
    const playerZ = Player.getZ();
    const positions = cachedLookPoints
        .filter((point) => Math.abs(point.x - playerX) < 64 && Math.abs(point.z - playerZ) < 64)
        .map((point) => new Vec3d(point.x, point.y + 0.2, point.z));
    Render3D.drawSizedBoxes(positions, 0.4, 0.4, 0.4, new RenderColor(255, 0, 255, 180), true, 1, true);
}

export function drawFloatingSpline(path) {
    if (!path || path.length < 2) return;
    if (renderedPath !== path) {
        renderedPoints = path.map((point) => new Vec3d(point.x + 0.5, point.y + 2.62, point.z + 0.5));
        renderedPath = path;
    }
    Render3D.drawLines(renderedPoints, new RenderColor(0, 255, 255, 255), 3, true);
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
