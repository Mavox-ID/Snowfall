import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import St from 'gi://St';
import Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {SeasonSim, COL_W, occludedAt, seasonOf, K_LEAF, K_DROP, K_PETAL, K_MOTE} from './sim.js';

const PAD = 4;
const SINK = 3;
const PAINT_S = 0.09;
const DOCK_MEMORY_S = 90;
const FALLBACK_MS = 120;
const SURFACE_S = 0.03;
const RAY_Q = 4;
const RAY_SLICES = 10;
const LEAF_COLORS = [[201, 64, 27], [232, 122, 28], [240, 184, 40], [150, 82, 28], [176, 52, 38], [214, 150, 40]];
const PETAL_COLORS = [[255, 196, 210], [255, 220, 228], [250, 170, 195]];
const PILE_COLORS = {
    winter: {fill: [0.97, 0.985, 1.0, 0.97], shade: [0.66, 0.76, 0.9, 0.28], line: [0.5, 0.62, 0.8, 0.5]},
    autumn: {fill: [0.5, 0.28, 0.1, 0.97], shade: [0.78, 0.42, 0.12, 0.45], line: [0.35, 0.18, 0.06, 0.6]},
    spring: {fill: [0.42, 0.62, 0.88, 0.5], shade: [0.2, 0.4, 0.72, 0.3], line: [0.88, 0.95, 1.0, 0.8]},
};
const DRAG_BEGIN = ['item-drag-begin', 'window-drag-begin'];
const DRAG_END = ['item-drag-end', 'item-drag-cancelled', 'window-drag-end', 'window-drag-cancelled'];

const flakePx = size => Math.max(2, Math.round(size));

export class Overlay {
    constructor(settings) {
        this._settings = settings;
        this._sim = new SeasonSim();
        this._cfg = {};
        this._tid = 0;
        this._last = 0;
        this._ptr = null;
        this._errors = 0;
        this._behindNow = null;
        this._frameDriven = false;
        this._poked = false;
        this._dragging = false;
        this._tracked = [];
        this._surfAt = 0;
        this._surfDt = 0;
        this._surfList = null;
        this._flakeActors = [];
        this._flakeVis = new Uint8Array(1400);
        this._fw = new Float32Array(1400);
        this._fh = new Float32Array(1400);
        this._fangPrev = new Float32Array(1400);
        this._rays = null;
        this._rayDirty = true;
        this._seasonAt = 0;
        this._W = 0;
        this._H = 0;
        this.onSeasonChange = null;
        this._flakeGen = -1;
        this._partActors = [];
        this._partVis = new Uint8Array(900);
        this._partGen = new Uint32Array(900);
        this._pileAreas = new Map();
        this._hv = new Float32Array(2048);
        this._dockMem = new Map();
        this._sigs = [];
    }

    enable() {
        this._root = new Clutter.Actor({name: 'seasons-overlay', reactive: false});
        this._pileLayer = new Clutter.Actor({reactive: false});
        this._flakeLayer = new Clutter.Actor({reactive: false});
        this._rayLayer = new Clutter.Actor({reactive: false});
        this._root.add_child(this._rayLayer);
        this._root.add_child(this._pileLayer);
        this._root.add_child(this._flakeLayer);

        this._readSettings();
        this._attach();
        this._resize();

        this._sigs.push([this._settings, this._settings.connect('changed', (_s, key) => this._onSetting(key))]);
        this._sigs.push([Main.layoutManager, Main.layoutManager.connect('monitors-changed', () => this._resize())]);
        this._sigs.push([global.display, global.display.connect('restacked', () => this._keepBehindWindows())]);
        this._sigs.push([global.stage, global.stage.connect('before-update', () => this._onBeforeUpdate())]);
        for (const name of DRAG_BEGIN)
            this._sigs.push([Main.overview, Main.overview.connect(name, () => this._setDragging(true))]);
        for (const name of DRAG_END)
            this._sigs.push([Main.overview, Main.overview.connect(name, () => this._setDragging(false))]);

        if (this._cfg.enabled && this._cfg.intensity !== 'off') this._sim.prefill();
        this._wake();
    }

    disable() {
        if (this._tid) {
            GLib.source_remove(this._tid);
            this._tid = 0;
        }
        for (const [obj, id] of this._sigs) obj.disconnect(id);
        this._sigs = [];
        if (this._root) {
            this._detach();
            this._root.destroy();
            this._root = null;
        }
        this._flakeActors = [];
        this._partActors = [];
        this._pileAreas.clear();
        this._dockMem.clear();
        this._tracked = [];
        this._surfList = null;
        this._rays = null;
        this._frameDriven = false;
        this._poked = false;
    }

    get season() {
        return this._cfg.season ?? 'winter';
    }

    _resolveSeason(value) {
        return value === 'auto' || !value ? seasonOf() : value;
    }

    _setDragging(on) {
        this._dragging = on;
        if (!this._root) return;
        if (on) this._root.hide();
        else this._wake();
    }

    clear() {
        this._sim.clear();
        this._wake();
    }

    _readSettings() {
        const s = this._settings;
        const prevSeason = this._cfg.season;
        this._cfg = {
            seasonSetting: s.get_string('season'),
            season: this._resolveSeason(s.get_string('season')),
            enabled: s.get_boolean('enabled'),
            intensity: s.get_string('intensity'),
            density: s.get_double('density'),
            flakeSize: s.get_double('flake-size'),
            wind: s.get_double('wind'),
            accumulate: s.get_boolean('accumulate'),
            accSpeed: s.get_double('accumulation-speed'),
            melt: s.get_boolean('melt'),
            groundSnow: s.get_boolean('ground-snow'),
            groundDepth: s.get_int('ground-depth'),
            windowSnow: s.get_boolean('window-snow'),
            dockSnow: s.get_boolean('dock-snow'),
            ledgeDepth: s.get_int('ledge-depth'),
            cursor: s.get_boolean('cursor-interaction'),
            behind: s.get_boolean('behind-windows'),
            hideFs: s.get_boolean('hide-on-fullscreen'),
            fps: s.get_int('fps'),
        };
        const c = this._cfg;
        this._sim.configure({
            intensity: c.intensity, density: c.density, wind: c.wind, accumulate: c.accumulate,
            melt: c.melt, cursor: c.cursor, flakeScale: c.flakeSize, depositRate: c.accSpeed, season: c.season,
        });
        if (prevSeason !== undefined && prevSeason !== c.season) {
            this._rayDirty = true;
            if (c.enabled && c.intensity !== 'off') this._sim.prefill();
            this.onSeasonChange?.();
        }
    }

    _onSetting(key) {
        if (!this._root) return;
        const wasEnabled = this._cfg.enabled;
        const wasIntensity = this._cfg.intensity;
        if (key === 'clear-counter') {
            this._sim.clear();
        } else {
            this._readSettings();
            if (key === 'behind-windows') {
                this._detach();
                this._attach();
            }
            if (key === 'enabled' && this._cfg.enabled && !wasEnabled) this._last = 0;
            if (key === 'intensity' && wasIntensity === 'off' && this._cfg.intensity !== 'off' && this._sim.aliveFlakes === 0)
                this._sim.prefill();
        }
        this._wake();
    }

    _attach() {
        const wg = global.window_group;
        if (this._cfg.behind) {
            wg.add_child(this._root);
            this._keepBehindWindows();
        } else {
            const parent = wg.get_parent();
            if (parent) {
                parent.add_child(this._root);
                parent.set_child_above_sibling(this._root, wg);
            } else {
                Main.layoutManager.uiGroup.add_child(this._root);
            }
        }
        this._behindNow = this._cfg.behind;
    }

    _detach() {
        if (this._behindNow === null) return;
        this._root.get_parent()?.remove_child(this._root);
        this._behindNow = null;
    }

    _keepBehindWindows() {
        try {
            const root = this._root;
            const wg = global.window_group;
            if (!root || !this._cfg.behind || !wg || root.get_parent() !== wg) return;

            const children = wg.get_children();
            const firstWindow = children.find(child => {
                if (child === root) return false;
                try {
                    const metaWindow = child.meta_window ??
                        (typeof child.get_meta_window === 'function' ? child.get_meta_window() : null);
                    return metaWindow !== null && metaWindow !== undefined;
                } catch (_e) {
                    return false;
                }
            });

            if (firstWindow) {
                wg.set_child_below_sibling(root, firstWindow);
                return;
            }

            const background = children.find(child => child !== root);
            if (background) wg.set_child_above_sibling(root, background);
        } catch (_e) {
            return;
        }
    }

    _resize() {
        if (!this._root) return;
        let W = 0, H = 0;
        for (const m of Main.layoutManager.monitors) {
            W = Math.max(W, m.x + m.width);
            H = Math.max(H, m.y + m.height);
        }
        this._W = W;
        this._H = H;
        this._rayDirty = true;
        this._root.set_position(0, 0);
        this._root.set_size(W, H);
        this._sim.resize(W, H);
        for (const p of this._sim.piles.values()) p.dirty = true;
        this._wake();
    }

    _wake() {
        if (!this._root || this._tid) return;
        this._arm(16);
    }

    _poke() {
        if (this._frameDriven || this._poked || !this._root) return;
        this._poked = true;
        this._arm(16);
    }

    _arm(ms) {
        if (this._tid) GLib.source_remove(this._tid);
        this._tid = GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.max(8, Math.round(ms)), () => {
            this._tid = 0;
            this._onTimer();
            return GLib.SOURCE_REMOVE;
        });
        GLib.Source.set_name_by_id(this._tid, '[seasons] tick');
    }

    _ensureTimer(ms) {
        if (!this._tid) this._arm(ms);
    }

    _onTimer() {
        if (!this._root) return;
        const now = GLib.get_monotonic_time() / 1e6;
        if (this._frameDriven && this._last && now - this._last < 0.06) {
            this._arm(FALLBACK_MS);
            return;
        }
        this._run();
    }

    _run() {
        if (!this._root) return;
        this._poked = false;
        try {
            this._tickInner();
            this._errors = 0;
        } catch (e) {
            console.error(`Seasons: error in tick loop: ${e}\n${e.stack ?? ''}`);
            this._frameDriven = false;
            if (++this._errors < 5) this._arm(1000);
        }
    }

    _onBeforeUpdate() {
        if (!this._root) return;
        try {
            if (this._frameDriven) {
                const now = GLib.get_monotonic_time() / 1e6;
                if (!this._last || now - this._last >= 0.8 / Math.max(1, this._cfg.fps)) this._run();
            }
            if (this._root && this._root.visible && this._tracked.length) this._nudgeWindowPiles();
        } catch (e) {
            console.error(`Seasons: error in frame hook: ${e}`);
        }
    }

    _nudgeWindowPiles() {
        let moved = false;
        for (const t of this._tracked) {
            const e = this._pileAreas.get(t.key);
            if (!e || !e.vis) continue;
            const r = t.win.get_frame_rect();
            const px = r.x + 10 - PAD, py = r.y - e.capI - PAD;
            if (px !== e.px || py !== e.py) {
                e.area.set_position(px, py);
                e.px = px;
                e.py = py;
                moved = true;
            }
        }
        if (moved) this._poke();
    }

    _tickInner() {
        const now = GLib.get_monotonic_time() / 1e6;
        let c = this._cfg;
        let dt = this._last ? now - this._last : 1 / 30;
        if (dt > 0.25) dt = 1 / 30;
        this._last = now;

        if (!c.enabled || this._dragging) {
            this._root.hide();
            this._last = 0;
            this._frameDriven = false;
            return;
        }
        if (c.hideFs && this._anyFullscreen()) {
            this._root.hide();
            this._last = 0;
            this._frameDriven = false;
            this._arm(500);
            return;
        }
        this._root.show();

        if (now - this._seasonAt > 60) {
            this._seasonAt = now;
            if (c.seasonSetting === 'auto' && seasonOf() !== c.season) {
                this._readSettings();
                c = this._cfg;
            }
        }

        const ptr = this._pointer(dt);
        this._surfDt += dt;
        if (!this._surfList || now - this._surfAt >= SURFACE_S) {
            this._surfList = this._collectSurfaces(now);
            this._surfAt = now;
            this._sim.syncSurfaces(this._surfList, this._surfDt);
            this._surfDt = 0;
        }
        this._sim.step(dt, ptr);
        this._render(now);

        if (this._sim.busy || this._sim.pointerNear(ptr)) {
            this._frameDriven = true;
            this._ensureTimer(FALLBACK_MS);
        } else {
            this._frameDriven = false;
            if (this._sim.piles.size > 0) this._arm(250);
        }
    }

    _anyFullscreen() {
        try {
            return Main.layoutManager.monitors.some(m => m.inFullscreen);
        } catch (_e) {
            return false;
        }
    }

    _pointer(dt) {
        const [x, y] = global.get_pointer();
        const p = this._ptr ?? (this._ptr = {x, y, vx: 0, vy: 0});
        const k = Math.min(1, dt * 20);
        const clampV = v => Math.max(-5000, Math.min(5000, v));
        p.vx += (clampV((x - p.x) / dt) - p.vx) * Math.max(0.5, k);
        p.vy += (clampV((y - p.y) / dt) - p.vy) * Math.max(0.5, k);
        p.x = x;
        p.y = y;
        return p;
    }

    _collectSurfaces(now) {
        const c = this._cfg;
        const lm = Main.layoutManager;
        const mons = lm.monitors;
        const out = [];
        const overview = Main.overview.visible;
        const ws = global.workspace_manager.get_active_workspace();

        const prof = this._sim.prof;
        if (!prof.piles) {
            this._tracked = [];
            return [];
        }
        const switching = this._workspaceSwitching();
        const wins = [];
        const tracked = [];
        for (const a of global.get_window_actors()) {
            const w = a.meta_window;
            if (!w) continue;
            const t = w.get_window_type();
            if (t !== Meta.WindowType.NORMAL && t !== Meta.WindowType.DIALOG && t !== Meta.WindowType.MODAL_DIALOG) continue;
            if (w.minimized) continue;
            if (!w.get_workspace() && !w.is_on_all_workspaces()) continue;
            const r = w.get_frame_rect();
            const fs = w.is_fullscreen();
            wins.push({
                key: `w${w.get_stable_sequence()}`, x: r.x, y: r.y, w: r.width, h: r.height, win: w,
                fs, mon: w.get_monitor(),
                shown: a.visible && w.located_on_workspace(ws) && !fs && !switching && !this._displaced(a, w),
            });
        }

        const docks = c.dockSnow ? this._findDocks(mons, now) : [];

        if (c.windowSnow && prof.ledges) {
            for (let i = 0; i < wins.length; i++) {
                const W = wins[i];
                if (W.fs || W.w < 90 || W.mon < 0 || W.mon >= mons.length) continue;
                const wa = lm.getWorkAreaForMonitor(W.mon);
                const room = W.y - wa.y;
                if (room < 8) continue;
                const cap = Math.min(c.ledgeDepth, room - 2);
                const occl = [];
                for (let j = i + 1; j < wins.length; j++) {
                    const Q = wins[j];
                    if (!Q.shown) continue;
                    if (Q.y < W.y && Q.y + Q.h > W.y - cap && Q.x < W.x + W.w && Q.x + Q.w > W.x) occl.push([Q.x, Q.x + Q.w]);
                }
                if (W.shown) tracked.push({key: W.key, win: W.win});
                out.push({
                    key: W.key, kind: 'window', x0: W.x + 10, x1: W.x + W.w - 10, y: W.y, cap,
                    occl, hidden: overview || !W.shown,
                });
            }
        }

        this._tracked = tracked;

        if (prof.ledges) for (const d of docks) out.push(d.surface);

        if (c.groundSnow) {
            const disp = global.display;
            for (let i = 0; i < mons.length; i++) {
                if (disp.get_monitor_neighbor_index(i, Meta.DisplayDirection.DOWN) !== -1) continue;
                const m = mons[i];
                const bottom = m.y + m.height;
                const occl = [];
                for (const d of docks) if (d.mon === i && !d.surface.hidden) occl.push([d.rx, d.rx + d.rw]);
                if (c.behind) {
                    for (const W of wins) {
                        if (W.shown && W.y < bottom && W.y + W.h > bottom - c.groundDepth && W.x < m.x + m.width && W.x + W.w > m.x)
                            occl.push([W.x, W.x + W.w]);
                    }
                }
                out.push({
                    key: `ground:${i}`, kind: 'ground', x0: m.x, x1: m.x + m.width, y: bottom, cap: c.groundDepth, occl,
                    wallL: disp.get_monitor_neighbor_index(i, Meta.DisplayDirection.LEFT) === -1,
                    wallR: disp.get_monitor_neighbor_index(i, Meta.DisplayDirection.RIGHT) === -1,
                });
            }
        }
        return out;
    }

    _workspaceSwitching() {
        try {
            return !!Main.wm._workspaceAnimation?._switchData;
        } catch (_e) {
            return false;
        }
    }

    _displaced(actor, win) {
        try {
            const [ax, ay] = actor.get_transformed_position();
            const b = win.get_buffer_rect();
            return Math.abs(ax - b.x) > 300 || Math.abs(ay - b.y) > 300;
        } catch (_e) {
            return false;
        }
    }

    _findDocks(mons, now) {
        const found = [];
        let tracked = [];
        try {
            tracked = Main.layoutManager._trackedActors ?? [];
        } catch (_e) {}

        tracked.forEach((t, idx) => {
            try {
                const a = t.actor;
                if (!a || a === this._root || !a.visible || !a.mapped) return;
                const target = (a.dash && typeof a.dash.get_transformed_position === 'function') ? a.dash : a;
                const [x, y] = target.get_transformed_position();
                const [w, h] = target.get_transformed_size();
                if (!(w >= 120 && h >= 16 && h <= 260)) return;
                const cx = x + w / 2, cy = y + h / 2;
                const mi = mons.findIndex(m => cx >= m.x && cx < m.x + m.width && cy >= m.y && cy < m.y + m.height);
                if (mi < 0) return;
                const m = mons[mi], bottom = m.y + m.height;
                if (y < m.y + m.height * 0.5) return;
                if (y > bottom - 6) return;
                if (y + h < bottom - 6) return;
                found.push({
                    key: `dock:${idx}`, mon: mi, rx: x, rw: w,
                    surface: {
                        key: `dock:${idx}`, kind: 'dock', x0: x + 8, x1: x + w - 8, y: Math.round(y),
                        cap: this._cfg.ledgeDepth, occl: [], hidden: Main.overview.visible,
                    },
                });
            } catch (_e) {}
        });

        const seen = new Set();
        for (const d of found) {
            seen.add(d.key);
            this._dockMem.set(d.key, {d, t: now});
        }
        for (const [key, m] of this._dockMem) {
            if (seen.has(key)) continue;
            if (now - m.t > DOCK_MEMORY_S) this._dockMem.delete(key);
            else found.push({...m.d, surface: {...m.d.surface, hidden: true}});
        }
        return found;
    }

    _render(now) {
        const sim = this._sim;
        this._renderPiles(now);
        this._renderFlakes(sim);
        this._renderParticles(sim);
        this._updateRays(now);
    }

    _rebuildFlakes() {
        for (const a of this._flakeActors) a?.destroy();
        this._flakeActors = [];
        this._flakeVis.fill(0);
        this._fangPrev.fill(0);
        this._flakeGen = this._sim.flakeGen;
    }

    _makeFlake(i) {
        const sim = this._sim;
        const kind = sim.fkind[i];
        const alpha = sim.falpha[i].toFixed(2);
        let w, h, style;
        if (kind === K_LEAF) {
            w = Math.max(4, Math.round(sim.fsz[i]));
            h = Math.max(3, Math.round(w * 0.72));
            const [r, g, b] = LEAF_COLORS[sim.fcol[i] % LEAF_COLORS.length];
            style = `background-color: rgba(${r},${g},${b},${alpha}); border-radius: ${w}px 0 ${w}px 0;`;
        } else if (kind === K_DROP) {
            w = Math.max(1, Math.round(sim.cfg.flakeScale));
            h = Math.max(4, Math.round(sim.fsz[i]));
            style = `background-color: rgba(185,212,255,${alpha}); border-radius: 1px;`;
        } else if (kind === K_PETAL) {
            w = Math.max(3, Math.round(sim.fsz[i]));
            h = Math.max(2, Math.round(w * 0.6));
            const [r, g, b] = PETAL_COLORS[sim.fcol[i] % PETAL_COLORS.length];
            style = `background-color: rgba(${r},${g},${b},${alpha}); border-radius: ${w}px ${Math.round(w * 0.3)}px;`;
        } else if (kind === K_MOTE) {
            w = h = Math.max(2, Math.round(sim.fsz[i]));
            style = `background-color: rgba(255,244,190,${alpha}); border-radius: ${w}px; box-shadow: 0 0 ${w * 2 + 2}px rgba(255,232,140,0.85);`;
        } else {
            w = h = flakePx(sim.fsz[i]);
            const outline = w >= 4 ? 'border: 1px solid rgba(105,135,180,0.32);' : '';
            style = `background-color: rgba(255,255,255,${alpha}); border-radius: ${w}px; ${outline}`;
        }
        const a = new St.Widget({reactive: false, width: w, height: h, style});
        if (kind === K_LEAF || kind === K_DROP || kind === K_PETAL) a.set_pivot_point(0.5, 0.5);
        this._fw[i] = w;
        this._fh[i] = h;
        a.hide();
        this._flakeLayer.add_child(a);
        return a;
    }

    _renderFlakes(sim) {
        if (sim.flakeGen !== this._flakeGen) this._rebuildFlakes();
        const vis = this._flakeVis;
        for (let i = 0; i < sim.flakeHigh; i++) {
            let a = this._flakeActors[i];
            if (sim.fAlive[i]) {
                if (!a) a = this._flakeActors[i] = this._makeFlake(i);
                if (!vis[i]) { a.show(); vis[i] = 1; }
                a.set_translation(sim.fx[i] - this._fw[i] / 2, sim.fy[i] - this._fh[i] / 2, 0);
                const kind = sim.fkind[i];
                if (kind === K_LEAF || kind === K_DROP || kind === K_PETAL) {
                    const ang = sim.fang[i];
                    if (Math.abs(ang - this._fangPrev[i]) > 0.4) {
                        a.rotation_angle_z = ang;
                        this._fangPrev[i] = ang;
                    }
                } else if (kind === K_MOTE) {
                    a.opacity = Math.round(255 * Math.max(0, Math.min(1, sim.fvis[i])));
                }
            } else if (vis[i]) {
                a.hide();
                vis[i] = 0;
            }
        }
    }

    _partStyle(kind, s, gen) {
        const season = this._cfg.season;
        if (season === 'autumn') {
            const [r, g, b] = LEAF_COLORS[gen % LEAF_COLORS.length];
            const rad = kind === 1 ? `${s}px` : `${s}px 0 ${s}px 0`;
            return `background-color: rgb(${r},${g},${b}); border-radius: ${rad};`;
        }
        if (season === 'spring') {
            if (kind === 3) return 'border: 1px solid rgba(225,240,255,0.85); border-radius: 8px;';
            const c = kind === 1 ? '225,238,255' : '165,200,240';
            return `background-color: rgb(${c}); border-radius: ${s}px;`;
        }
        const outline = (kind !== 1 && s >= 3) ? 'border: 1px solid rgba(105,135,180,0.32);' : '';
        return `background-color: rgb(255,255,255); border-radius: ${s}px; ${outline}`;
    }

    _renderParticles(sim) {
        const vis = this._partVis;
        for (let i = 0; i < sim.partHigh; i++) {
            let a = this._partActors[i];
            if (sim.pAlive[i]) {
                if (!a) {
                    a = this._partActors[i] = new St.Widget({reactive: false});
                    this._flakeLayer.add_child(a);
                }
                const kind = sim.pkind[i];
                const s = Math.max(1, Math.round(sim.psz[i]));
                if (this._partGen[i] !== sim.pgen[i]) {
                    this._partGen[i] = sim.pgen[i];
                    if (kind === 3) {
                        a.set_size(16, 6);
                        a.set_pivot_point(0.5, 0.5);
                    } else {
                        a.set_size(s, s);
                        a.set_scale(1, 1);
                    }
                    a.set_style(this._partStyle(kind, s, sim.pgen[i]));
                }
                if (!vis[i]) { a.show(); vis[i] = 1; }
                const life = sim.page[i] / Math.max(0.001, sim.plife[i]);
                let fade = sim.pal[i];
                if (kind === 1 || kind === 4) fade *= Math.max(0, 1 - life);
                else if (kind === 3) {
                    fade *= Math.max(0, 1 - life);
                    const k = 0.3 + 1.3 * Math.min(1, life);
                    a.set_scale(k, k);
                }
                a.opacity = Math.round(fade * 255);
                const hw = kind === 3 ? 8 : s / 2, hh = kind === 3 ? 3 : s / 2;
                a.set_translation(sim.px[i] - hw, sim.py[i] - hh, 0);
            } else if (vis[i]) {
                a.hide();
                vis[i] = 0;
            }
        }
    }

    _renderPiles(now) {
        const sim = this._sim;
        for (const [key, p] of sim.piles) {
            let e = this._pileAreas.get(key);
            const visible = !p.hidden && p.maxH > 0.12;
            if (!visible) {
                if (e && e.vis) { e.area.hide(); e.vis = false; e.stale = true; }
                p.dirty = false;
                continue;
            }
            if (!e) {
                const area = new St.DrawingArea({reactive: false});
                area.connect('repaint', a => this._paintPile(a, key));
                this._pileLayer.add_child(area);
                e = {area, vis: true, w: 0, h: 0, px: NaN, py: NaN, t: 0, stale: true, capI: 0};
                this._pileAreas.set(key, e);
            }
            const capI = Math.ceil(p.cap);
            const w = Math.ceil(p.x1 - p.x0) + 2 * PAD, h = capI + PAD + SINK + 2;
            const px = Math.round(p.x0) - PAD, py = Math.round(p.y) - capI - PAD;
            e.capI = capI;
            if (e.w !== w || e.h !== h) { e.area.set_size(w, h); e.w = w; e.h = h; e.stale = true; }
            if (e.px !== px || e.py !== py) { e.area.set_position(px, py); e.px = px; e.py = py; }
            if (!e.vis) { e.area.show(); e.vis = true; e.stale = true; }
            if ((p.dirty || e.stale) && now - e.t >= PAINT_S) {
                e.area.queue_repaint();
                e.t = now; p.dirty = false; e.stale = false;
            }
        }
        for (const [key, e] of this._pileAreas) {
            if (sim.piles.has(key)) continue;
            e.area.destroy();
            this._pileAreas.delete(key);
        }
    }

    _paintPile(area, key) {
        const p = this._sim.piles.get(key);
        const cr = area.get_context();
        try {
            cr.setOperator(0);
            cr.paint();
            cr.setOperator(2);
            if (!p) return;

            const n = p.n, c = p.cols, base = PAD + Math.ceil(p.cap);
            if (this._hv.length < n) this._hv = new Float32Array(n + 64);
            const hv = this._hv;
            for (let i = 0; i < n; i++) {
                if (p.occl.length && occludedAt(p.occl, p.x0 + (i + 0.5) * COL_W)) { hv[i] = 0; continue; }
                const a = i > 0 ? c[i - 1] : c[i], b = i < n - 1 ? c[i + 1] : c[i];
                hv[i] = a * 0.25 + c[i] * 0.5 + b * 0.25;
            }
            const season = this._cfg.season;
            const pal = PILE_COLORS[season] ?? PILE_COLORS.winter;
            let i = 0;
            while (i < n) {
                if (hv[i] < 0.12) { i++; continue; }
                let j = i;
                while (j < n && hv[j] >= 0.12) j++;
                this._drawRun(cr, hv, i, j, base, pal);
                if (season === 'autumn') this._drawLeafDots(cr, hv, i, j, base);
                i = j;
            }
        } finally {
            cr.$dispose();
        }
    }

    _drawLeafDots(cr, hv, i0, j0, base) {
        for (let ci = 0; ci < 4; ci++) {
            const [r, g, b] = LEAF_COLORS[ci];
            let any = false;
            cr.newPath();
            for (let k = i0; k < j0; k += 2) {
                if (hv[k] < 1.2 || (Math.imul(k, 2654435761) >>> 0) % 4 !== ci) continue;
                const x = PAD + (k + 0.5) * COL_W, y = base - hv[k] + 1;
                cr.moveTo(x - 2.2, y + 1);
                cr.lineTo(x, y - 1.6);
                cr.lineTo(x + 2.2, y + 1);
                cr.lineTo(x, y + 2.6);
                cr.closePath();
                any = true;
            }
            if (!any) continue;
            cr.setSourceRGBA(r / 255, g / 255, b / 255, 0.95);
            cr.fill();
        }
    }

    _drawRun(cr, hv, i0, j0, base, pal) {
        const xl = PAD + i0 * COL_W, xr = PAD + j0 * COL_W;

        cr.newPath();
        cr.moveTo(xl, base + SINK);
        cr.lineTo(xl, base);
        for (let k = i0; k < j0; k++) cr.lineTo(PAD + (k + 0.5) * COL_W, base - hv[k]);
        cr.lineTo(xr, base);
        cr.lineTo(xr, base + SINK);
        cr.closePath();
        cr.setSourceRGBA(...pal.fill);
        cr.fill();

        cr.newPath();
        cr.moveTo(xl, base + SINK);
        cr.lineTo(xl, base);
        for (let k = i0; k < j0; k++) cr.lineTo(PAD + (k + 0.5) * COL_W, base - hv[k] * 0.38);
        cr.lineTo(xr, base);
        cr.lineTo(xr, base + SINK);
        cr.closePath();
        cr.setSourceRGBA(...pal.shade);
        cr.fill();

        cr.newPath();
        cr.moveTo(xl, base);
        for (let k = i0; k < j0; k++) cr.lineTo(PAD + (k + 0.5) * COL_W, base - hv[k]);
        cr.lineTo(xr, base);
        cr.setLineWidth(1);
        cr.setSourceRGBA(...pal.line);
        cr.stroke();
    }

    _updateRays(now) {
        const c = this._cfg, sim = this._sim;
        const strength = sim.sunStrength;
        const on = c.season === 'summer' && c.enabled && strength > 0 && this._W > 0;
        if (!on) {
            if (this._rays) this._rayLayer.hide();
            return;
        }
        if (!this._rays) {
            this._rays = [0, 1].map(idx => {
                const area = new St.DrawingArea({reactive: false});
                area.connect('repaint', a => this._paintRays(a, idx));
                area.set_scale(RAY_Q, RAY_Q);
                this._rayLayer.add_child(area);
                return area;
            });
            this._rayDirty = true;
        }
        if (this._rayDirty) {
            const qw = Math.ceil(this._W / RAY_Q), qh = Math.ceil(this._H / RAY_Q);
            for (const area of this._rays) {
                area.set_size(qw, qh);
                area.queue_repaint();
            }
            this._rayDirty = false;
        }
        this._rayLayer.show();
        this._rays[0].opacity = Math.round(255 * strength * (0.68 + 0.32 * Math.sin(now * 0.35)));
        this._rays[1].opacity = Math.round(255 * strength * (0.62 + 0.38 * Math.sin(now * 0.23 + 2)));
    }

    _paintRays(area, idx) {
        const cr = area.get_context();
        try {
            cr.setOperator(0);
            cr.paint();
            cr.setOperator(2);
            const [w, h] = area.get_surface_size();
            if (!w || !h) return;
            const sx = w * 0.88, sy = -h * 0.12;
            const diag = Math.hypot(w, h) * 1.15;
            if (idx === 0) {
                for (let j = 0; j < 14; j++) {
                    cr.newPath();
                    cr.arc(sx, sy, diag * 0.5 * (1 - j / 14), 0, Math.PI * 2);
                    cr.setSourceRGBA(1, 0.96, 0.72, 0.03);
                    cr.fill();
                }
            }
            const N = idx === 0 ? 8 : 13;
            const base = idx === 0 ? 0.085 : 0.06;
            for (let k = 0; k < N; k++) {
                const jit = Math.sin(k * 12.9898 + idx * 4.1) * 0.5 + 0.5;
                const ang = (100 + 62 * (k + 0.3 + 0.4 * jit) / N) * Math.PI / 180;
                const spread = (idx === 0 ? 3.4 : 1.7) * (0.6 + 0.8 * jit) * Math.PI / 180;
                const dx = Math.cos(ang), dy = Math.sin(ang);
                for (let layer = 0; layer < 3; layer++) {
                    const wk = 1 - layer * 0.33;
                    for (let sl = 0; sl < RAY_SLICES; sl++) {
                        const d0 = diag * sl / RAY_SLICES, d1 = diag * (sl + 1) / RAY_SLICES;
                        const o0 = Math.tan(spread * wk) * d0, o1 = Math.tan(spread * wk) * d1;
                        cr.newPath();
                        cr.moveTo(sx + dx * d0 - dy * o0, sy + dy * d0 + dx * o0);
                        cr.lineTo(sx + dx * d1 - dy * o1, sy + dy * d1 + dx * o1);
                        cr.lineTo(sx + dx * d1 + dy * o1, sy + dy * d1 - dx * o1);
                        cr.lineTo(sx + dx * d0 + dy * o0, sy + dy * d0 - dx * o0);
                        cr.closePath();
                        cr.setSourceRGBA(1, 0.95, 0.7, base * 0.4 * Math.pow(1 - sl / RAY_SLICES, 1.4));
                        cr.fill();
                    }
                }
            }
        } finally {
            cr.$dispose();
        }
    }
}
