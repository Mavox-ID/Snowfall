import * as M from './mocks.mjs';
globalThis.global = M.globalMock;
const { SeasonSim, seasonOf, K_LEAF, K_DROP, K_MOTE } = await import('../extension/sim.js');
const { Overlay } = await import('../extension/overlay.js');

const assert = (c, m) => { if (!c) { console.error('FAIL:', m); process.exit(1); } };
let seed = 777;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

assert(seasonOf(new Date(2026, 11, 18)) === 'winter', 'december is winter');
assert(seasonOf(new Date(2026, 0, 5)) === 'winter', 'january is winter');
assert(seasonOf(new Date(2026, 3, 5)) === 'spring', 'april is spring');
assert(seasonOf(new Date(2026, 6, 5)) === 'summer', 'july is summer');
assert(seasonOf(new Date(2026, 9, 5)) === 'autumn', 'october is autumn');

const scene = () => [
    { key: 'ground:0', kind: 'ground', x0: 0, x1: 1366, y: 768, cap: 24, occl: [], wallL: true, wallR: true },
    { key: 'w1', kind: 'window', x0: 110, x1: 700, y: 120, cap: 12, occl: [] },
];
const stat = (sim, k) => sim.piles.get(k)?.maxH ?? 0;
const dt = 1 / 30;

function run(sim, seconds, ptr = null) {
    for (let i = 0; i < seconds * 30; i++) {
        sim.syncSurfaces(scene(), dt);
        sim.step(dt, ptr);
        for (const p of sim.piles.values()) for (let j = 0; j < p.n; j++)
            assert(Number.isFinite(p.cols[j]) && p.cols[j] >= -1e-3 && p.cols[j] <= p.cap + 1e-3, `${sim.cfg.season}: bad column ${p.key}[${j}]=${p.cols[j]}`);
        for (let j = 0; j < sim.flakeHigh; j++) if (sim.fAlive[j])
            assert(Number.isFinite(sim.fx[j] + sim.fy[j] + sim.fang[j] + sim.fvis[j]), `${sim.cfg.season}: NaN flake`);
    }
}
const make = (season, extra = {}) => {
    const sim = new SeasonSim({ rand });
    sim.resize(1366, 768);
    sim.configure({ intensity: 'heavy', depositRate: 1.5, season, ...extra });
    sim.prefill();
    return sim;
};
const kinds = sim => { const set = new Set(); for (let i = 0; i < sim.flakeHigh; i++) if (sim.fAlive[i]) set.add(sim.fkind[i]); return set; };

{
    const sim = make('autumn');
    assert(kinds(sim).size === 1 && kinds(sim).has(K_LEAF), 'autumn: only leaves fall');
    run(sim, 120);
    console.log(`autumn: flakes=${sim.aliveFlakes} ground=${stat(sim, 'ground:0').toFixed(1)} w1=${stat(sim, 'w1').toFixed(1)}`);
    assert(stat(sim, 'ground:0') > 3, 'autumn: leaves pile up on the ground');
    assert(stat(sim, 'w1') > 1, 'autumn: leaves lie on windows');
    let windy = 0;
    for (let i = 0; i < 6000; i++) { sim.time += 0.1; sim._updateWeather(0.1); windy = Math.max(windy, Math.abs(sim.wind)); }
    assert(windy > 30, 'autumn: gusts of wind are strong: ' + windy.toFixed(1));
}
{
    const sim = make('spring');
    const k = kinds(sim);
    assert(k.has(K_DROP) && !k.has(K_LEAF), 'spring: rain falls');
    run(sim, 60);
    const g = stat(sim, 'ground:0');
    console.log(`spring: flakes=${sim.aliveFlakes} parts=${sim.alivePart} puddle=${g.toFixed(2)} w1=${stat(sim, 'w1').toFixed(2)}`);
    assert(g > 0.5 && g <= 24 * 0.17 + 1e-3, 'spring: a shallow puddle forms on the ground: ' + g);
    assert(!sim.piles.has('w1') || stat(sim, 'w1') < 2.1, 'spring: windows stay dry');
    sim.configure({ intensity: 'off' });
    run(sim, 240);
    assert(sim.aliveFlakes === 0, 'spring: rain stopped');
    assert(stat(sim, 'ground:0') < g * 0.2, 'spring: puddles dry out: ' + stat(sim, 'ground:0'));
}
{
    const sim = make('summer');
    assert(kinds(sim).size === 1 && kinds(sim).has(K_MOTE), 'summer: only glints of light');
    run(sim, 60);
    assert(sim.aliveFlakes > 20, 'summer: glints are alive: ' + sim.aliveFlakes);
    assert(stat(sim, 'ground:0') === 0, 'summer: nothing piles up');
    assert(sim.sunStrength > 0.5, 'summer: sun strength');
    sim.configure({ intensity: 'off' });
    run(sim, 20);
    assert(sim.aliveFlakes === 0 && sim.sunStrength === 0, 'summer: effects fade out');
}
{
    const sim = make('winter');
    run(sim, 90);
    const before = stat(sim, 'ground:0');
    assert(before > 3, 'winter still piles up');
    sim.configure({ season: 'autumn' });
    assert(sim.aliveFlakes === 0 && stat(sim, 'ground:0') === 0, 'changing the season resets the scene');
    sim.prefill();
    assert(kinds(sim).has(K_LEAF) && kinds(sim).size === 1, 'new season, new particles');
    run(sim, 5, { x: 300, y: 740, vx: 800, vy: 0 });
}

const settings = M.makeSettings({
    enabled: true, season: 'autumn', intensity: 'heavy', density: 1, 'flake-size': 1, wind: 1, accumulate: true,
    'accumulation-speed': 2, melt: false, 'ground-snow': true, 'ground-depth': 24, 'window-snow': true, 'dock-snow': true,
    'ledge-depth': 12, 'cursor-interaction': true, 'behind-windows': false, 'hide-on-fullscreen': true, fps: 60,
});
M.uiGroup.add_child(M.globalMock.window_group);
M.globalMock._windows = [M.makeWindow(1, 100, 120, 600, 400)];
M.Main.layoutManager._trackedActors = [];
const ov = new Overlay(settings);
let changes = 0;
ov.onSeasonChange = () => changes++;
ov.enable();
const go = n => { for (let i = 0; i < n; i++) if (!M.runNextTimer()) return; };
const frames = n => { for (let i = 0; i < n; i++) { M.advance(17); M.globalMock.emit(M.globalMock.stage, 'before-update'); } };
go(30); frames(600);
assert(ov.season === 'autumn', 'overlay reports the season');
{
    const leaf = ov._flakeActors.find((a, i) => a && ov._sim.fAlive[i]);
    assert(leaf && /border-radius: \d+px 0 \d+px 0/.test(leaf.style), 'leaves are drawn as leaf shapes: ' + leaf?.style);
    assert(ov._sim.piles.get('ground:0').maxH > 1, 'overlay: ground has leaves');
    assert(M.stats.repaints > 0, 'overlay: leaf piles painted');
}
settings.set('season', 'spring'); go(5); frames(300);
assert(ov.season === 'spring' && changes === 1, 'season switched to spring, callback fired');
{
    const drop = ov._flakeActors.find((a, i) => a && ov._sim.fAlive[i] && ov._sim.fkind[i] === K_DROP);
    assert(drop && drop.width <= 2 && drop.height >= 4, 'raindrops are thin streaks');
    assert([...ov._sim.piles.keys()].every(k => k.startsWith('ground')), 'spring: only the ground collects water');
}
settings.set('season', 'summer'); go(5); frames(300);
assert(ov.season === 'summer' && changes === 2, 'season switched to summer');
assert(ov._rays && ov._rays.length === 2 && ov._rayLayer.visible, 'sun rays are shown in summer');
assert(ov._rays[0].width > 0 && ov._rays[0].sx === 4, 'rays are drawn small and scaled up');
assert(ov._sim.piles.size === 0, 'summer: no piles tracked');
settings.set('season', 'winter'); go(5); frames(60);
assert(ov._rayLayer.visible === false, 'rays hidden outside summer');
settings.set('season', 'auto'); go(5);
assert(['winter', 'spring', 'summer', 'autumn'].includes(ov.season), 'auto resolves to a real season');
ov.disable();
console.log('OK');
