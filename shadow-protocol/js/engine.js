/* ============================================================
 * SP 規則引擎：只有「規則」，不碰畫面、不碰 DOM。
 * 遊戲（game.html）、關卡編輯器（editor.html）、測試共用——同一條規則只在這裡決定。
 *
 * 規則來源：docs/SP遊戲設計_攻防全循環.md（§11 光區、§16 鑰匙／鎖／惡意封包、§19 可見性）。
 * 獨立的 Python 實作在 tools/solver.py，tools/regress.py 會拿兩邊交叉驗證。
 *
 * 座標：左上 (0,0)，x 向右、y 向下。格子以字串 "x,y" 放進 Set。
 * 面向值：0→ 2↓ 4← 6↑（八方向的偶數項，順時針每 45°）。
 * ============================================================ */
(function (root) {
  "use strict";
  const DIRVEC = { 0: [1, 0], 2: [0, 1], 4: [-1, 0], 6: [0, -1] };
  const PACKET_RANGE = 5;                 // 惡意封包射程（格）
  const DEG2RAD = Math.PI / 180;

  const key = (x, y) => x + "," + y;
  const wallSetOf = L => new Set(L.walls.map(w => key(w[0], w[1])));

  /* Bresenham 走過的格子，不含起點與終點 */
  function lineCells(x0, y0, x1, y1) {
    const c = []; let dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1, dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1, e = dx + dy, x = x0, y = y0;
    while (true) {
      if (!(x === x0 && y === y0) && !(x === x1 && y === y1)) c.push([x, y]);
      if (x === x1 && y === y1) break;
      const e2 = 2 * e; if (e2 >= dy) { e += dy; x += sx; } if (e2 <= dx) { e += dx; y += sy; }
    }
    return c;
  }

  /* 燈泡光區：360°、半徑 r、受牆遮擋。off＝已被癱瘓的燈泡索引（Set）。
   * lit＝危險格（踩到就暴露）；litWall＝被光打到的牆面（看得見，但不是危險格）。 */
  function lightCells(L, off) {
    const C = L.grid.cols, R = L.grid.rows, W = wallSetOf(L), lit = new Set(), litWall = new Set();
    L.bulbs.forEach((b, i) => {
      if (off && off.has(i)) return;
      for (let y = 0; y < R; y++) for (let x = 0; x < C; x++) {
        if (Math.hypot(x - b.x, y - b.y) - 0.3 > b.r) continue;
        if (lineCells(b.x, b.y, x, y).some(([cx, cy]) => W.has(key(cx, cy)))) continue;
        (W.has(key(x, y)) ? litWall : lit).add(key(x, y));
      }
    });
    return { lit, litWall };
  }

  /* 視野（扇形）：受牆遮擋、忍者自己那格排除在外。isWall(x,y)、inB(x,y) 由呼叫端提供。 */
  function fovCells(isWall, inB, cx, cy, dirDeg, angleDeg, radius) {
    const facing = dirDeg * DEG2RAD, half = (angleDeg * DEG2RAD) / 2, EPS = 1e-9, out = new Set();
    const norm = a => Math.atan2(Math.sin(a), Math.cos(a));
    for (let y = cy - radius; y <= cy + radius; y++) {
      for (let x = cx - radius; x <= cx + radius; x++) {
        if (!inB(x, y)) continue;
        if (x === cx && y === cy) continue;
        const dx = (x + 0.5) - (cx + 0.5), dy = (y + 0.5) - (cy + 0.5);
        if (Math.hypot(dx, dy) - 0.3 > radius + EPS) continue;
        if (Math.abs(norm(Math.atan2(dy, dx) - facing)) > half + EPS) continue;
        let blocked = false, px = cx, py = cy;
        for (const [nx, ny] of lineCells(cx, cy, x, y)) {
          if (nx !== px && ny !== py) { if (isWall(px, ny) || isWall(nx, py)) { blocked = true; break; } }
          if (isWall(nx, ny)) { out.add(key(nx, ny)); blocked = true; break; }
          px = nx; py = ny;
        }
        if (!blocked) out.add(key(x, y));
      }
    }
    return out;
  }

  /* 最小堆（Dijkstra 用） */
  function Heap() {
    const a = []; let seq = 0;
    return {
      get size() { return a.length; },
      push(cost, item) {
        a.push([cost, seq++, item]); let i = a.length - 1;
        while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] < a[i][0] || (a[p][0] === a[i][0] && a[p][1] < a[i][1])) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
      },
      pop() {
        const top = a[0], last = a.pop();
        if (a.length) {
          a[0] = last; let i = 0;
          for (;;) {
            let l = 2 * i + 1, r = l + 1, m = i;
            if (l < a.length && (a[l][0] < a[m][0] || (a[l][0] === a[m][0] && a[l][1] < a[m][1]))) m = l;
            if (r < a.length && (a[r][0] < a[m][0] || (a[r][0] === a[m][0] && a[r][1] < a[m][1]))) m = r;
            if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m;
          }
        }
        return top;
      }
    };
  }

  /* 最短解：步數＝前進＋破壞（轉向不算步數）。狀態含位置、面向、已取鑰匙、已癱瘓燈泡、已用封包。
   * 回傳 { steps, acts }（acts：forward／left／right／shoot）；無解回傳 null。
   * 目標＝第一份資料（data[0]）。opt.extraBlocked＝額外不能踩的格子（Set，例如編輯器的雷射束）。 */
  function solve(L, opt) {
    opt = opt || {};
    const C = L.grid.cols, R = L.grid.rows, W = wallSetOf(L), extra = opt.extraBlocked || new Set();
    const locks = new Map((L.locks || []).map(l => [key(l.x, l.y), l.id]));
    const keys = new Map((L.keys || []).map(k => [key(k.x, k.y), k.id]));
    const bulbs = L.bulbs, P = (L.tools && L.tools.packet) || 0, cache = new Map();
    const lit = off => {
      if (!cache.has(off)) { const s = new Set(); for (let i = 0; i < bulbs.length; i++) if (off >> i & 1) s.add(i); cache.set(off, lightCells(L, s).lit); }
      return cache.get(off);
    };
    const n = L.ninja, t = key(L.data[0].x, L.data[0].y);
    const start = [n.x, n.y, n.dir || 0, 0, 0, 0], enc = s => s.join(",");
    const dist = new Map([[enc(start), 0]]), parent = new Map(), pq = Heap(); pq.push(0, start);
    while (pq.size) {
      const [d, , s] = pq.pop(), id = enc(s);
      if (dist.get(id) < d) continue;
      const [x, y, dr, pk, off, used] = s;
      if (key(x, y) === t) {
        const acts = []; let c = id; while (parent.has(c)) { const [p, a] = parent.get(c); acts.push(a); c = p; }
        return { steps: d, acts: acts.reverse() };
      }
      const push = (ns, nd, act) => { const k = enc(ns); if (nd < (dist.has(k) ? dist.get(k) : Infinity)) { dist.set(k, nd); parent.set(k, [id, act]); pq.push(nd, ns); } };
      push([x, y, (dr + 2) % 8, pk, off, used], d, "right");
      push([x, y, (dr + 6) % 8, pk, off, used], d, "left");
      const [vx, vy] = DIRVEC[dr], tx = x + vx, ty = y + vy, tk = key(tx, ty);
      if (tx >= 0 && tx < C && ty >= 0 && ty < R && !W.has(tk) && !extra.has(tk)) {
        const open = !(locks.has(tk) && !(pk >> locks.get(tk) & 1));
        if (open && !lit(off).has(tk)) push([tx, ty, dr, keys.has(tk) ? pk | (1 << keys.get(tk)) : pk, off, used], d + 1, "forward");   // 踩到亮格＝失敗，不是合法的下一步
      }
      if (used < P) {
        for (let i = 1; i <= PACKET_RANGE; i++) {
          const cx = x + vx * i, cy = y + vy * i, ck = key(cx, cy);
          if (cx < 0 || cx >= C || cy < 0 || cy >= R || W.has(ck)) break;
          if (locks.has(ck) && !(pk >> locks.get(ck) & 1)) break;
          const hit = bulbs.findIndex((b, bi) => b.x === cx && b.y === cy && !(off >> bi & 1));
          if (hit >= 0) { push([x, y, dr, pk, off | (1 << hit), used + 1], d + 1, "shoot"); break; }
        }
      }
    }
    return null;
  }

  root.SP = { DIRVEC, PACKET_RANGE, lineCells, lightCells, fovCells, solve, key };
})(typeof window !== "undefined" ? window : globalThis);
