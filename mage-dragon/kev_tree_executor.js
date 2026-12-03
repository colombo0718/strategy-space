/**
 * 通用決策樹執行器（JS 版，瀏覽器 + Node 18+ 通用）
 *
 * 對應 Python 版 kev_tree_executor.py 的 run_decision / run_single_node / run_loop_candidates。
 * 讀策略檔 JSON（docs/通用決策樹策略檔json標準格式規範.md），從 entry_node 走到終點，
 * 每個節點打 Kev System One API，組出 final_action 並回傳決策紀錄。
 *
 * 零領域知識：不認識任何遊戲，欄位名、選項、分支全寫在策略檔。
 *
 * 用法（瀏覽器）：
 *   <script src="kev_tree_executor.js"></script>
 *   const kev = KevTree.makeKevCaller({ baseUrl: "http://100.98.51.69:7000/kev/v1/systemone" });
 *   const rec = await KevTree.runDecision(tree, state, kev);
 *
 * 用法（Node）：const KevTree = require("./kev_tree_executor.js");
 *
 * 與 Python 版的差異：
 *   - 全部 async（fetch 是非同步）。
 *   - 瀏覽器不能跑 `tailscale status`，base URL 由呼叫端傳入（見 makeKevCaller）。
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.KevTree = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // ------------------------------------------------------------------ Kev 連線

  /**
   * 建立 kev_caller：(stateText, questions) => Promise<resp>。
   * 不吞例外；備援是走樹邏輯的責任。逾時用 AbortController。
   */
  function makeKevCaller({ baseUrl, timeoutMs = 10000 } = {}) {
    if (!baseUrl) throw new Error("makeKevCaller 需要 baseUrl（例：http://<ai-server Tailscale IP>:7000/kev/v1/systemone）");
    return async function callKev(stateText, questions) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const resp = await fetch(baseUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ state: stateText, questions }),
          signal: ctrl.signal,
        });
        if (!resp.ok) throw new Error(`Kev API HTTP ${resp.status}: ${(await resp.text()).slice(0, 500)}`);
        return await resp.json();
      } finally {
        clearTimeout(timer);
      }
    };
  }

  // ------------------------------------------------------------------ 狀態路徑 / 模板

  function getPath(obj, path, dflt) {
    if (dflt === undefined) dflt = null;
    let cur = obj;
    for (const part of String(path).split(".")) {
      if (cur === null || cur === undefined) return dflt;
      if (Array.isArray(cur)) {
        if (!/^-?\d+$/.test(part)) return dflt;
        const idx = parseInt(part, 10);
        if (idx < 0 || idx >= cur.length) return dflt;
        cur = cur[idx];
      } else if (typeof cur === "object") {
        if (!Object.prototype.hasOwnProperty.call(cur, part)) return dflt;
        cur = cur[part];
      } else {
        return dflt;
      }
    }
    return cur === undefined ? dflt : cur;
  }

  function extractStateSubset(fullState, fieldPaths) {
    const out = {};
    for (const p of fieldPaths) out[p] = getPath(fullState, p);
    return out;
  }

  const TEMPLATE_RE = /\{\{\s*([\w.]+)\s*\}\}/g;

  function toStr(v) {
    return typeof v === "object" && v !== null ? JSON.stringify(v) : String(v);
  }

  function renderTemplate(text, snapshot, fullState) {
    return text.replace(TEMPLATE_RE, (whole, key) => {
      if (Object.prototype.hasOwnProperty.call(snapshot, key) && snapshot[key] !== null) return toStr(snapshot[key]);
      let v = getPath(snapshot, key);
      if (v !== null) return toStr(v);
      if (fullState) {
        v = getPath(fullState, key);
        if (v !== null) return toStr(v);
      }
      return whole; // 找不到就保留原樣，不靜默吃掉錯誤
    });
  }

  // ------------------------------------------------------------------ 受限 filter（不用 eval）

  const FILTER_RE = /^\s*([\w.]+)\s*(==|!=)\s*(true|false|'[^']*'|"[^"]*"|-?\d+(?:\.\d+)?)\s*$/;

  function evalSimpleFilter(expr, item) {
    const m = FILTER_RE.exec(expr);
    if (!m) throw new Error(`filter 運算式不支援（只允許單一 == / != 比較）: ${JSON.stringify(expr)}`);
    const [, fieldPath, op, raw] = m;
    const actual = getPath(item, fieldPath);
    let expected;
    if (raw === "true" || raw === "false") expected = raw === "true";
    else if (raw[0] === "'" || raw[0] === '"') expected = raw.slice(1, -1);
    else expected = Number(raw);
    return op === "==" ? actual === expected : actual !== expected;
  }

  // ------------------------------------------------------------------ 選項 / fallback

  function resolveOptions(node, fullState) {
    const options = node.options;
    if (options && typeof options === "object" && !("from_state" in options)) {
      const out = {};
      for (const [k, v] of Object.entries(options)) out[String(k)] = String(v);
      return out;
    }
    const items = getPath(fullState, options.from_state, []) || [];
    const valueField = options.value_field || "value";
    const labelField = options.label_field || "label";
    const out = {};
    for (const item of items) {
      if (item === null || typeof item !== "object") continue;
      if (options.filter && !evalSimpleFilter(options.filter, item)) continue;
      const value = String(item[valueField]);
      out[value] = String(item[labelField] !== undefined ? item[labelField] : value);
    }
    return out;
  }

  function applyFallbackRule(fallback, fullState) {
    if (fallback === null || typeof fallback !== "object" || !("from_state" in fallback)) return fallback;
    const items = getPath(fullState, fallback.from_state, []) || [];
    const rule = fallback.rule || "first";
    const pick = (it) => (it && typeof it === "object" ? (it.index !== undefined ? it.index : it.value) : it);
    if (rule === "first_usable") {
      for (const it of items) if (it && typeof it === "object" && it.usable) return pick(it);
    }
    return items.length ? pick(items[0]) : null;
  }

  // ------------------------------------------------------------------ 節點執行

  async function runSingleNode(nodeId, tree, fullState, kevCaller) {
    const node = tree.nodes[nodeId];
    const type = node.type;
    const snapshot = extractStateSubset(fullState, node.state_fields || []);
    const question = renderTemplate(node.question, snapshot, fullState);
    const goal = tree.goal || "";
    const threshold = node.confidence_threshold !== undefined ? node.confidence_threshold : 0.5;
    const instructions = `[目標：${goal}] ${question}`;

    let payload;
    if (type === "noul") payload = { type: "noul", instructions };
    else if (type === "choice") payload = { type: "choice", instructions, criteria: resolveOptions(node, fullState) };
    else if (type === "score") payload = { type: "score", instructions, criteria: node.criteria };
    else throw new Error(`runSingleNode 不支援 type=${JSON.stringify(type)}（loop_candidates 另外處理）`);

    const fb = () => applyFallbackRule(node.fallback, fullState);
    let raw;
    try {
      const resp = await kevCaller(JSON.stringify(snapshot), { q: payload });
      raw = resp.answers.q;
      if (raw === undefined || raw === null) throw new Error("回應缺少 answers.q");
    } catch (e) {
      return { node_id: nodeId, state_snapshot: snapshot, question_rendered: question,
               kev_raw_output: null, answer: fb(), confidence: null, fallback_used: true, error: String(e.message || e) };
    }

    let answer, confidence;
    if (type === "noul") {
      const n = raw.noul;
      confidence = n >= 0.5 ? n : 1 - n;
      answer = n >= 0.5 ? "true" : "false";
    } else if (type === "choice") {
      answer = raw.choice;
      confidence = raw.confidence;
    } else {
      answer = raw.score;
      confidence = raw.confidence;
    }

    if (confidence < threshold) {
      return { node_id: nodeId, state_snapshot: snapshot, question_rendered: question,
               kev_raw_output: raw, answer: fb(), confidence, fallback_used: true };
    }
    return { node_id: nodeId, state_snapshot: snapshot, question_rendered: question,
             kev_raw_output: raw, answer, confidence, fallback_used: false };
  }

  async function runLoopCandidates(nodeId, tree, fullState, kevCaller) {
    const node = tree.nodes[nodeId];
    const candidates = getPath(fullState, node.candidates_from, []) || [];
    const goal = tree.goal || "";
    const answerType = node.answer_type || "noul";

    const kept = [];
    const questions = {};
    candidates.forEach((cand, i) => {
      if (node.candidate_filter && !evalSimpleFilter(node.candidate_filter, cand)) return;
      const snap = node.per_candidate_state_fields ? extractStateSubset(cand, node.per_candidate_state_fields) : cand;
      const text = renderTemplate(node.question, snap, cand);
      const instructions = `[目標：${goal}] ${text}`;
      questions[`candidate_${i}`] = answerType === "noul"
        ? { type: "noul", instructions }
        : { type: "score", instructions, criteria: node.criteria };
      kept.push(i);
    });

    let answers = {};
    try {
      if (kept.length) {
        const resp = await kevCaller(JSON.stringify({ candidates_count: kept.length }), questions);
        answers = resp.answers || {};
      }
    } catch (e) {
      answers = {};
    }

    const results = kept.map((i) => {
      const raw = answers[`candidate_${i}`];
      const fbv = node.fallback_per_candidate !== undefined ? node.fallback_per_candidate : 0.0;
      let score, fallbackUsed;
      if (raw === undefined || raw === null) {
        score = typeof fbv === "boolean" ? (fbv ? 1.0 : 0.0) : Number(fbv);
        fallbackUsed = true;
      } else {
        score = answerType === "noul" ? raw.noul : raw.score;
        fallbackUsed = false;
      }
      return {
        candidate_index: i,
        state_snapshot: extractStateSubset(candidates[i], node.per_candidate_state_fields || []),
        score, fallback_used: fallbackUsed,
      };
    });

    const selected = applySelectRule(node.select_rule, results, candidates);
    for (const c of results) c.selected = selected.includes(c.candidate_index);
    return { candidates: results, final_selection: selected };
  }

  function applySelectRule(rule, results, candidates) {
    const ranked = [...results].sort((a, b) => b.score - a.score);
    if (rule.type === "top_k") return ranked.slice(0, rule.k !== undefined ? rule.k : 1).map((c) => c.candidate_index);
    if (rule.type === "all_above_threshold") {
      const th = rule.threshold !== undefined ? rule.threshold : 0.5;
      return ranked.filter((c) => c.score >= th).map((c) => c.candidate_index);
    }
    if (rule.type === "top_score_within_budget") {
      const budget = candidates.length ? candidates[0][rule.budget_field] : undefined;
      const minPicks = rule.min_picks !== undefined ? rule.min_picks : 1;
      const out = [];
      let spent = 0;
      for (const c of ranked) {
        const cost = candidates[c.candidate_index][rule.cost_field] || 0;
        if (budget !== undefined && spent + cost > budget && out.length >= minPicks) continue;
        out.push(c.candidate_index);
        spent += cost;
      }
      return out;
    }
    throw new Error(`不支援的 select_rule.type: ${JSON.stringify(rule.type)}`);
  }

  // ------------------------------------------------------------------ 動作組裝 / 走樹

  function substituteActionTemplate(tpl, answer, selected) {
    if (Array.isArray(tpl)) return tpl.map((v) => substituteActionTemplate(v, answer, selected));
    if (tpl !== null && typeof tpl === "object") {
      const out = {};
      for (const [k, v] of Object.entries(tpl)) out[k] = substituteActionTemplate(v, answer, selected);
      return out;
    }
    if (tpl === "$answer") return answer;
    if (tpl === "$selected") return selected;
    return tpl;
  }

  /**
   * 對外主入口。回傳 { path, final_action }。
   * opts: { startNode, maxHops }
   */
  async function runDecision(tree, fullState, kevCaller, opts) {
    const { startNode = null, maxHops = 20 } = opts || {};
    const record = { path: [], final_action: null };
    let nodeId = startNode || tree.entry_node;

    for (let hop = 0; hop < maxHops; hop++) {
      const node = tree.nodes[nodeId];
      if (!node) throw new Error(`策略檔沒有節點 ${JSON.stringify(nodeId)}`);

      if (node.type === "loop_candidates") {
        const r = await runLoopCandidates(nodeId, tree, fullState, kevCaller);
        record.path.push({ node_id: nodeId, candidates: r.candidates,
                           select_rule_applied: node.select_rule.type, final_selection: r.final_selection });
        record.final_action = substituteActionTemplate(node.action_template, null, r.final_selection);
        return record;
      }

      const trace = await runSingleNode(nodeId, tree, fullState, kevCaller);
      record.path.push(trace);

      if (node.terminal) {
        record.final_action = substituteActionTemplate(node.action_template, trace.answer, null);
        return record;
      }
      const tr = node.transitions || {};
      const next = tr[String(trace.answer)] !== undefined ? tr[String(trace.answer)] : tr["*"];
      if (next === undefined || next === null) {
        throw new Error(`節點 ${nodeId} 的 transitions 沒有對應答案 ${JSON.stringify(trace.answer)} 的分支、也沒有 '*' 預設分支`);
      }
      nodeId = next;
    }
    throw new Error(`樹走訪超過 maxHops=${maxHops} 還沒走到終點，疑似 transitions 成環`);
  }

  return {
    makeKevCaller, runDecision, runSingleNode, runLoopCandidates,
    getPath, extractStateSubset, renderTemplate, evalSimpleFilter,
  };
});
