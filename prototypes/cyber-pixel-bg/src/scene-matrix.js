/**
 * 方案三主引擎：《电路霓虹 · 量子生态矩阵》（Cyber Circuit Bio-Matrix）
 *
 * 负责维护 PCB 电路拓扑上的数据光包路由、高压链式脉冲爆发、
 * 7 只赛博纳米像素虫自主 AI 与拖拽电弧状态，渲染委托给 scene-matrix-render.js。
 */

import { createRng } from './core.js';
import { buildMatrixPcb } from './scene-matrix-pcb.js';
import { MATRIX_NEON, renderMatrixFrame } from './scene-matrix-render.js';

/** 创建《电路霓虹 · 量子生态矩阵》背景场景实例 */
export function createMatrixScene() {
  const rng = createRng(88483141);
  let pcb = null;
  let w = 420;
  let h = 260;

  const sim = {
    packets: [],
    nanobots: [],
    waves: [],
    sparks: [],
    dragAnchor: null,
  };

  let corePulseTimer = 0;
  let wasPointerDown = false;

  function findNearestNode(x, y, maxDist = Infinity) {
    let best = -1;
    let bestD2 = maxDist * maxDist;
    for (let i = 0; i < pcb.nodes.length; i++) {
      const nd = pcb.nodes[i];
      if (!nd.edges.length) continue;
      const d2 = (nd.x - x) ** 2 + (nd.y - y) ** 2;
      if (d2 < bestD2) { bestD2 = d2; best = i; }
    }
    return best;
  }

  function spawnPacket(fromNodeId, edgeId, colorIdx, generation = 0, speedMul = 1) {
    if (sim.packets.length >= 96) return;
    const edge = pcb.edges[edgeId];
    if (!edge) return;
    sim.packets.push({
      edgeId,
      from: fromNodeId,
      to: edge.a === fromNodeId ? edge.b : edge.a,
      progress: 0,
      speed: (38 + rng() * 44) * speedMul,
      colorIdx: colorIdx % MATRIX_NEON.length,
      gen: generation,
    });
  }

  function triggerCascade(nodeId, colorSeed = 0, burstWaves = true) {
    if (nodeId < 0 || !pcb) return;
    const nd = pcb.nodes[nodeId];
    nd.energy = 1.4;
    if (burstWaves) {
      sim.waves.push({
        x: nd.x,
        y: nd.y,
        r: 2,
        maxR: 62,
        life: 1.0,
        rgb: MATRIX_NEON[colorSeed % MATRIX_NEON.length].rgb,
      });
    }
    for (let i = 0; i < nd.edges.length; i++) {
      spawnPacket(nodeId, nd.edges[i], (colorSeed + i) % MATRIX_NEON.length, 2, 1.45);
    }
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + rng() * 0.4;
      const s = 18 + rng() * 28;
      sim.sparks.push({
        x: nd.x, y: nd.y,
        vx: Math.cos(a) * s, vy: Math.sin(a) * s,
        life: 0.55 + rng() * 0.35,
        color: MATRIX_NEON[(colorSeed + i) % MATRIX_NEON.length].hex,
      });
    }
    for (let i = 0; i < sim.nanobots.length; i++) {
      const bot = sim.nanobots[i];
      if (Math.hypot(bot.x - nd.x, bot.y - nd.y) < 56) {
        bot.excited = 1.0;
        bot.hop = 4.5;
      }
    }
  }

  function initEntities() {
    sim.packets.length = 0;
    sim.nanobots.length = 0;
    sim.waves.length = 0;
    sim.sparks.length = 0;

    const activeNodes = pcb.nodes.filter(n => n.edges.length > 0);
    for (let i = 0; i < Math.min(26, activeNodes.length); i++) {
      const nd = activeNodes[Math.floor(rng() * activeNodes.length)];
      spawnPacket(nd.id, nd.edges[Math.floor(rng() * nd.edges.length)], i % MATRIX_NEON.length, 0, 1);
    }

    for (let i = 0; i < 7; i++) {
      const nd = activeNodes[Math.floor(rng() * activeNodes.length)];
      if (!nd) break;
      sim.nanobots.push({
        nodeId: nd.id,
        targetId: nd.id,
        x: nd.x,
        y: nd.y,
        t: 1,
        wait: rng() * 0.8,
        speed: 1.5 + rng() * 0.9,
        phase: rng() * 6.28,
        excited: 0,
        hop: 0,
        trail: [],
        color: i % 3 === 0 ? '#66f7ff' : i % 3 === 1 ? '#f84fcc' : '#39ff88',
      });
    }
  }

  function resize(bw, bh, state) {
    w = bw;
    h = bh;
    pcb = buildMatrixPcb(bw, bh, Boolean(state?.isLight));
    sim.dragAnchor = null;
    initEntities();
  }

  function onImpact(x, y) {
    if (!pcb) return;
    const nodeId = findNearestNode(x, y, 48);
    if (nodeId >= 0) {
      triggerCascade(nodeId, Math.floor(rng() * MATRIX_NEON.length), true);
    } else {
      sim.waves.push({ x: pcb.core.x, y: pcb.core.y, r: 4, maxR: 88, life: 1.0, rgb: MATRIX_NEON[0].rgb });
      for (let i = 0; i < pcb.coreRingNodes.length; i++) triggerCascade(pcb.coreRingNodes[i], i, false);
    }
  }

  function update(dt, state) {
    if (!pcb) return;
    const running = state.runState === 'running';
    const px = state.pointer.x;
    const py = state.pointer.y;

    if (state.pointer.down && !wasPointerDown) {
      const anchorId = findNearestNode(px, py, 36);
      sim.dragAnchor = anchorId >= 0 ? pcb.nodes[anchorId] : { x: px, y: py, id: -1 };
    } else if (!state.pointer.down && wasPointerDown && sim.dragAnchor) {
      const endId = findNearestNode(px, py, 42);
      if (endId >= 0) triggerCascade(endId, 1, true);
      sim.dragAnchor = null;
    }
    wasPointerDown = state.pointer.down;

    for (let i = 0; i < pcb.nodes.length; i++) {
      const nd = pcb.nodes[i];
      if (nd.energy > 0) nd.energy = Math.max(0, nd.energy - dt * 1.35);
      if (state.pointer.active) {
        const d = Math.hypot(nd.x - px, nd.y - py);
        if (d < 28) nd.energy = Math.max(nd.energy, (1 - d / 28) * 0.92);
      }
    }
    for (let i = 0; i < pcb.edges.length; i++) {
      if (pcb.edges[i].glow > 0) pcb.edges[i].glow = Math.max(0, pcb.edges[i].glow - dt * 1.1);
    }

    corePulseTimer += dt * (running ? 2.6 : 0.85);
    if (corePulseTimer >= 1.0 && pcb.coreRingNodes.length > 0) {
      corePulseTimer = 0;
      const count = running ? 4 : 1;
      for (let k = 0; k < count; k++) {
        const rid = pcb.coreRingNodes[Math.floor(rng() * pcb.coreRingNodes.length)];
        const nd = pcb.nodes[rid];
        nd.energy = 1.0;
        spawnPacket(rid, nd.edges[Math.floor(rng() * nd.edges.length)], running ? k : Math.floor(rng() * 3), running ? 1 : 0, running ? 1.5 : 1.0);
      }
      if (running) {
        sim.waves.push({ x: pcb.core.x, y: pcb.core.y, r: 8, maxR: Math.max(w, h) * 0.55, life: 0.72, rgb: MATRIX_NEON[0].rgb });
      }
    }

    const speedFactor = running ? 1.65 : 1.0;
    for (let i = sim.packets.length - 1; i >= 0; i--) {
      const pk = sim.packets[i];
      const edge = pcb.edges[pk.edgeId];
      pk.progress += (pk.speed * speedFactor * dt) / Math.max(6, edge.len);
      edge.glow = Math.max(edge.glow, 0.92);
      edge.tint = pk.colorIdx;
      if (pk.progress < 1) continue;

      const dest = pcb.nodes[pk.to];
      dest.energy = Math.max(dest.energy, 1.05);
      const candidates = dest.edges.filter(eid => eid !== pk.edgeId);
      if (pk.gen > 0 && candidates.length > 0) {
        const branches = Math.min(2, candidates.length);
        for (let b = 0; b < branches; b++) {
          spawnPacket(dest.id, candidates[Math.floor(rng() * candidates.length)], (pk.colorIdx + b) % MATRIX_NEON.length, pk.gen - 1, 1.15);
        }
        sim.packets.splice(i, 1);
      } else if (candidates.length > 0 && sim.packets.length < 44) {
        const nextEdge = candidates[Math.floor(rng() * candidates.length)];
        const ne = pcb.edges[nextEdge];
        pk.edgeId = nextEdge;
        pk.from = dest.id;
        pk.to = ne.a === dest.id ? ne.b : ne.a;
        pk.progress = 0;
      } else {
        sim.packets.splice(i, 1);
      }
    }

    if (sim.packets.length < 18 && pcb.edges.length > 0) {
      const e = pcb.edges[Math.floor(rng() * pcb.edges.length)];
      spawnPacket(e.a, e.id, Math.floor(rng() * MATRIX_NEON.length), 0, 1);
    }

    for (let i = 0; i < sim.nanobots.length; i++) {
      const bot = sim.nanobots[i];
      bot.excited = Math.max(0, bot.excited - dt * 1.4);
      if (bot.hop > 0) bot.hop = Math.max(0, bot.hop - dt * 16);

      if (bot.t < 1) {
        bot.t = Math.min(1, bot.t + dt * bot.speed * (running ? 1.55 : 1 + bot.excited));
        const a = pcb.nodes[bot.nodeId];
        const b = pcb.nodes[bot.targetId];
        bot.x = a.x + (b.x - a.x) * bot.t;
        bot.y = a.y + (b.y - a.y) * bot.t;
        if (Math.random() < 0.45) {
          bot.trail.push([bot.x, bot.y]);
          if (bot.trail.length > 4) bot.trail.shift();
        }
        if (bot.t >= 1) {
          bot.nodeId = bot.targetId;
          pcb.nodes[bot.nodeId].energy = Math.max(pcb.nodes[bot.nodeId].energy, 0.78);
          bot.wait = running ? 0.12 : 0.25 + rng() * 0.75;
        }
      } else {
        bot.wait -= dt;
        if (bot.wait <= 0) {
          const cur = pcb.nodes[bot.nodeId];
          if (cur && cur.edges.length > 0) {
            let chosen = cur.edges[Math.floor(rng() * cur.edges.length)];
            if (state.pointer.active && Math.hypot(cur.x - px, cur.y - py) < 96) {
              let bestScore = Infinity;
              for (let k = 0; k < cur.edges.length; k++) {
                const eid = cur.edges[k];
                const e = pcb.edges[eid];
                const other = pcb.nodes[e.a === cur.id ? e.b : e.a];
                const score = Math.hypot(other.x - px, other.y - py) + rng() * 14;
                if (score < bestScore) { bestScore = score; chosen = eid; }
              }
              bot.excited = Math.max(bot.excited, 0.65);
            }
            const edge = pcb.edges[chosen];
            bot.targetId = edge.a === cur.id ? edge.b : edge.a;
            bot.t = 0;
          }
        }
      }
    }

    for (let i = sim.waves.length - 1; i >= 0; i--) {
      sim.waves[i].r += dt * 95;
      sim.waves[i].life -= dt * 1.25;
      if (sim.waves[i].life <= 0 || sim.waves[i].r > sim.waves[i].maxR) sim.waves.splice(i, 1);
    }
    for (let i = sim.sparks.length - 1; i >= 0; i--) {
      const sp = sim.sparks[i];
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.vx *= 0.92;
      sp.vy *= 0.92;
      sp.life -= dt * 1.5;
      if (sp.life <= 0) sim.sparks.splice(i, 1);
    }
  }

  function render(ctx, state) {
    if (!pcb) return;
    renderMatrixFrame(ctx, pcb, sim, state);
  }

  return { id: 'matrix', name: '电路霓虹 · 量子生态矩阵', resize, update, render, onImpact };
}
