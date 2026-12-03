/**
 * tree-kit.js — 法師鬥惡龍「外部 AI 決策檔」閉環工具
 *
 *   下載提示詞 → 玩家請自己的 AI 產出決策檔 JSON → 上傳 + 驗證 → 試跑除錯
 *   → 法師A「決策樹」模式打一整局 → 下載執行紀錄（.json / .md）→ 貼回給 AI 優化
 *
 * 依賴：kev_tree_executor.js（全域 KevTree）。瀏覽器與 Node 皆可載入（Node 只匯出純函式，供測試）。
 * UI 由 initUI() 動態注入「🌳 決策檔」卡片，不需要改動 index.html 的 HTML 結構。
 */
(function (root, factory) {
  const kit = factory(root);
  if (typeof module === "object" && module.exports) module.exports = kit;
  else root.TreeKit = kit;
})(typeof self !== "undefined" ? self : this, function (root) {
  "use strict";

  const DEFAULT_KEV_URL = "http://100.98.51.69:7000/kev/v1/systemone";

  // ------------------------------------------------------------------ 狀態 schema

  const MAGE_TEXT = [
    "無", "詠唱閃電中（本回合強制施放）", "詠唱護盾中（本回合強制施放）", "詠唱補血中（本回合強制施放）",
    "上回合施放了閃電", "上回合施放了護盾", "上回合施放了補血",
  ];
  const DRAGON_TEXT = ["沒有蓄力", "吸氣中", "抬手中", "上回合噴火", "上回合爪擊"];

  // 與 ai-kit/02-決策樹規格.md 第 3 節同步；改這裡要一起改文件。
  const STATE_FIELDS = {
    "turn": "回合數",
    "me.hp": "我的 HP", "me.action": "我的狀態代碼", "me.action_text": "我的狀態說明",
    "ally.hp": "隊友 HP", "ally.alive": "隊友是否存活", "ally.action": "隊友狀態代碼", "ally.action_text": "隊友狀態說明",
    "dragon.hp": "惡龍 HP", "dragon.action": "惡龍上回合動作", "dragon.action_text": "惡龍動作說明",
    "dragon.chargeTurns": "惡龍蓄力回合數", "dragon.can_fire_now": "此回合噴火是否有效", "dragon.can_claw_now": "此回合爪擊是否有效",
  };

  /** 把遊戲的 gs 轉成決策樹看得到的狀態（視角：法師 A = me）。只含已公開資訊，不含惡龍本回合的秘密選擇。 */
  function buildState(gs) {
    const a = gs.mageA, b = gs.mageB, d = gs.dragon;
    return {
      turn: gs.turn,
      me: { hp: a.hp, action: a.action, action_text: MAGE_TEXT[a.action] },
      ally: { hp: b.hp, alive: b.hp > 0, action: b.action, action_text: MAGE_TEXT[b.action] },
      dragon: {
        hp: d.hp, action: d.action, action_text: DRAGON_TEXT[d.action], chargeTurns: d.chargeTurns,
        can_fire_now: d.action === 1 && d.chargeTurns >= 2,
        can_claw_now: d.action === 2 && d.chargeTurns >= 1,
      },
    };
  }

  const PRESETS = {
    "開局（雙方滿血、龍沒蓄力）": { turn: 1, me: { hp: 5, action: 0 }, ally: { hp: 5, action: 0 }, dragon: { hp: 20, action: 0, chargeTurns: 0 } },
    "龍吸氣第 2 回合": { turn: 4, me: { hp: 5, action: 0 }, ally: { hp: 5, action: 0 }, dragon: { hp: 20, action: 1, chargeTurns: 2 } },
    "龍抬手第 1 回合": { turn: 3, me: { hp: 5, action: 4 }, ally: { hp: 5, action: 4 }, dragon: { hp: 16, action: 2, chargeTurns: 1 } },
    "我 1 血、隊友 2 血": { turn: 8, me: { hp: 1, action: 0 }, ally: { hp: 2, action: 0 }, dragon: { hp: 12, action: 0, chargeTurns: 0 } },
    "隊友已倒下": { turn: 9, me: { hp: 3, action: 0 }, ally: { hp: 0, action: 0 }, dragon: { hp: 9, action: 1, chargeTurns: 1 } },
    "隊友正被強制施放閃電": { turn: 5, me: { hp: 4, action: 0 }, ally: { hp: 5, action: 1 }, dragon: { hp: 18, action: 0, chargeTurns: 0 } },
  };

  /** 簡化版 gs（預設值），用 buildState 補齊衍生欄位，供試跑用。 */
  function presetToState(p) {
    return buildState({ turn: p.turn, mageA: p.me, mageB: p.ally, dragon: p.dragon });
  }

  // ------------------------------------------------------------------ 驗證

  const NODE_TYPES = ["noul", "choice", "score", "loop_candidates"];
  const LEGAL_ACTIONS = ["0", "1", "2", "3"];

  function fieldKnown(p) { return Object.prototype.hasOwnProperty.call(STATE_FIELDS, p); }

  /**
   * 驗證策略檔。回傳 { errors: [], warnings: [] }；errors 非空就不應該拿去打比賽。
   * 每條訊息都寫「哪個節點、哪個欄位、怎麼修」，方便玩家原樣貼回給 AI。
   */
  function validateTree(tree) {
    const errors = [], warnings = [];
    const E = (m) => errors.push(m), W = (m) => warnings.push(m);

    if (tree === null || typeof tree !== "object" || Array.isArray(tree)) {
      return { errors: ["根層必須是 JSON 物件"], warnings };
    }
    if (tree.format_version !== "1.0") W(`format_version 應為 "1.0"，目前是 ${JSON.stringify(tree.format_version)}`);
    if (tree.version === undefined) W("缺少 version（策略檔自己的版本號，建議字串 \"1\"）");
    if (tree.game !== "mage-dragon") W(`game 應為 "mage-dragon"，目前是 ${JSON.stringify(tree.game)}`);
    if (typeof tree.goal !== "string" || !tree.goal.trim()) E("缺少 goal（目標傾向，必填；會加到每個節點的問題前面）");
    if (typeof tree.entry_node !== "string") E("缺少 entry_node（字串）");
    if (tree.nodes === null || typeof tree.nodes !== "object" || Array.isArray(tree.nodes) || !Object.keys(tree.nodes || {}).length) {
      E("缺少 nodes（物件，至少一個節點）");
      return { errors, warnings };
    }
    const nodes = tree.nodes;
    if (typeof tree.entry_node === "string" && !nodes[tree.entry_node]) E(`entry_node "${tree.entry_node}" 不在 nodes 裡`);

    for (const [id, n] of Object.entries(nodes)) {
      const at = `節點 "${id}"`;
      if (n === null || typeof n !== "object") { E(`${at} 必須是物件`); continue; }

      if (!NODE_TYPES.includes(n.type)) { E(`${at} 的 type ${JSON.stringify(n.type)} 不合法（noul / choice / score）`); continue; }
      if (n.type === "loop_candidates") { E(`${at} 使用 loop_candidates，本遊戲沒有陣列狀態，不支援`); continue; }

      // state_fields
      if (!Array.isArray(n.state_fields)) E(`${at} 缺少 state_fields（陣列，可為空）`);
      else for (const p of n.state_fields) {
        if (typeof p !== "string" || !fieldKnown(p)) E(`${at} 的 state_fields 引用了不存在的欄位 ${JSON.stringify(p)}（合法欄位見《02-決策樹規格》第 3 節）`);
      }

      // question 與模板
      if (typeof n.question !== "string" || !n.question.trim()) E(`${at} 缺少 question（字串）`);
      else {
        for (const m of n.question.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)) {
          const p = m[1];
          if (!fieldKnown(p)) E(`${at} 的 question 內插了不存在的欄位 {{${p}}}`);
          else if (Array.isArray(n.state_fields) && !n.state_fields.includes(p)) W(`${at} 的 question 用了 {{${p}}}，但 state_fields 沒列它，執行器仍會從完整狀態補上，建議補進 state_fields`);
        }
      }

      // fallback
      if (n.fallback === undefined) E(`${at} 缺少 fallback（每個節點必填）`);

      // threshold
      if (n.confidence_threshold !== undefined && !(typeof n.confidence_threshold === "number" && n.confidence_threshold >= 0 && n.confidence_threshold <= 1)) {
        E(`${at} 的 confidence_threshold 必須是 0~1 的數字`);
      }

      // 型態專屬
      if (n.type === "noul") {
        if (n.fallback !== undefined && typeof n.fallback !== "boolean") E(`${at}（noul）的 fallback 必須是 true 或 false`);
      }
      let optionKeys = null;
      if (n.type === "choice") {
        if (n.options === null || typeof n.options !== "object" || Array.isArray(n.options)) E(`${at}（choice）缺少 options（「選項值→說明」的物件）`);
        else if ("from_state" in n.options) E(`${at} 使用 options.from_state 動態選項，本遊戲沒有陣列狀態，不支援`);
        else {
          optionKeys = Object.keys(n.options);
          if (optionKeys.length < 2) W(`${at} 的 options 少於 2 個選項，這題沒有意義`);
          if (n.fallback !== undefined && !optionKeys.includes(String(n.fallback))) E(`${at} 的 fallback ${JSON.stringify(n.fallback)} 不在 options 的 key 裡（${optionKeys.join("、")}）`);
        }
      }
      if (n.type === "score") {
        if (!Array.isArray(n.criteria) || !n.criteria.length) E(`${at}（score）缺少 criteria（字串陣列）`);
        W(`${at} 使用 score：量尺是 0~(criteria 項數-1)，不是 0~1；本遊戲建議改用 noul / choice`);
      }

      // 終點 / 轉移
      if (typeof n.terminal !== "boolean") E(`${at} 缺少 terminal（true / false）`);
      if (n.terminal === true) {
        const t = n.action_template;
        if (t === null || typeof t !== "object" || Array.isArray(t) || !("action" in t)) {
          E(`${at} 是終點，但 action_template 缺少或沒有 "action" 欄位（例：{"action":"$answer"}）`);
        } else if (t.action === "$answer") {
          if (n.type === "choice" && optionKeys) {
            const bad = optionKeys.filter((k) => !LEGAL_ACTIONS.includes(k));
            if (bad.length) E(`${at} 是終點且 action 取 $answer，但 options 有非 0~3 的選項值：${bad.join("、")}`);
          } else if (n.type === "noul") {
            E(`${at} 是 noul 終點，$answer 會是 "true"/"false"，不是 0~3 的招式；請改成 choice 或寫死 action 數字`);
          } else if (n.type === "score") {
            E(`${at} 是 score 終點，$answer 是連續分數，不是 0~3 的招式`);
          }
        } else if (!LEGAL_ACTIONS.includes(String(t.action))) {
          E(`${at} 的 action_template.action 是 ${JSON.stringify(t.action)}，必須是 0~3 或 "$answer"`);
        }
        if (n.fallback !== undefined && t && t.action === "$answer" && n.type === "choice" && !LEGAL_ACTIONS.includes(String(n.fallback))) {
          E(`${at} 是終點，fallback ${JSON.stringify(n.fallback)} 不是合法招式 0~3`);
        }
      } else if (n.terminal === false) {
        const tr = n.transitions;
        if (tr === null || typeof tr !== "object" || Array.isArray(tr) || !Object.keys(tr || {}).length) {
          E(`${at} 不是終點，卻缺少 transitions`);
        } else {
          for (const [ans, target] of Object.entries(tr)) {
            if (typeof target !== "string" || !nodes[target]) E(`${at} 的 transitions["${ans}"] 指向不存在的節點 ${JSON.stringify(target)}`);
          }
          const hasStar = "*" in tr;
          if (n.type === "noul") {
            for (const k of ["true", "false"]) if (!(k in tr) && !hasStar) E(`${at}（noul）的 transitions 缺少 "${k}"（也沒有 "*" 預設分支）`);
          } else if (n.type === "choice" && optionKeys) {
            for (const k of optionKeys) if (!(k in tr) && !hasStar) E(`${at}（choice）的 transitions 缺少選項 "${k}"（也沒有 "*" 預設分支）`);
            for (const k of Object.keys(tr)) if (k !== "*" && !optionKeys.includes(k)) W(`${at} 的 transitions 有 "${k}"，但 options 沒有這個選項，永遠不會走到`);
          } else if (n.type === "score" && !hasStar) {
            E(`${at}（score）的 transitions 需要 "*" 預設分支（score 答案是連續數字）`);
          }
        }
      }
    }

    // 可達性與迴圈
    if (typeof tree.entry_node === "string" && nodes[tree.entry_node]) {
      const reach = new Set(), stack = [];
      const succ = (id) => {
        const n = nodes[id];
        return n && n.terminal === false && n.transitions && typeof n.transitions === "object"
          ? Object.values(n.transitions).filter((t) => typeof t === "string" && nodes[t]) : [];
      };
      const color = {};
      let cycle = null;
      (function dfs(id) {
        color[id] = 1; stack.push(id); reach.add(id);
        for (const nx of succ(id)) {
          if (color[nx] === 1) { if (!cycle) cycle = stack.slice(stack.indexOf(nx)).concat(nx); }
          else if (!color[nx]) dfs(nx);
        }
        stack.pop(); color[id] = 2;
      })(tree.entry_node);
      if (cycle) E(`樹有迴圈：${cycle.join(" → ")}（執行器會在 20 步後報錯）`);
      for (const id of Object.keys(nodes)) if (!reach.has(id)) W(`節點 "${id}" 從 entry_node 走不到（孤立節點）`);
      if (![...reach].some((id) => nodes[id] && nodes[id].terminal === true)) E("從 entry_node 走不到任何終點節點（terminal: true）");
    }
    return { errors, warnings };
  }

  // ------------------------------------------------------------------ 紀錄 session

  function nowIso() { return new Date().toISOString(); }

  function newSession(treeInfo, kevUrl, validation) {
    return {
      format: "mage-dragon-tree-run/1",
      created_at: nowIso(),
      tree: treeInfo,
      kev_url: kevUrl,
      validation,
      dry_runs: [],
      games: [],
    };
  }

  function summarizePath(path) {
    return (path || []).map((t) => {
      const conf = t.confidence === null || t.confidence === undefined ? "—" : Number(t.confidence).toFixed(2);
      return `${t.node_id}=${t.answer}(${conf}${t.fallback_used ? ",fallback" : ""})`;
    }).join(" → ");
  }

  function sessionToMarkdown(s) {
    const L = [];
    const tr = s.tree || {};
    L.push("# 法師鬥惡龍・決策樹執行紀錄", "");
    L.push(`- 決策檔：${tr.file_name || "（未命名）"}　version=${tr.version ?? "?"}　goal=${tr.goal ?? "?"}`);
    L.push(`- Kev：${s.kev_url}`);
    L.push(`- 紀錄建立：${s.created_at}　匯出：${nowIso()}`, "");

    L.push("## 驗證結果");
    const v = s.validation || { errors: [], warnings: [] };
    if (!v.errors.length && !v.warnings.length) L.push("通過，無警告。");
    v.errors.forEach((m) => L.push(`- ❌ ${m}`));
    v.warnings.forEach((m) => L.push(`- ⚠️ ${m}`));
    L.push("");

    if (s.dry_runs.length) {
      L.push("## 試跑（單一狀態）");
      s.dry_runs.forEach((d, i) => {
        L.push(`### 試跑 ${i + 1}：${d.label}${d.offline ? "（不連 Kev，全 fallback）" : ""}`);
        L.push("狀態：`" + JSON.stringify(d.state) + "`");
        if (d.error) L.push(`❌ 執行錯誤：${d.error}`);
        else {
          L.push(`路徑：${summarizePath(d.record.path)}`);
          L.push(`最終動作：\`${JSON.stringify(d.record.final_action)}\`　耗時 ${d.ms} ms`);
          (d.record.path || []).filter((t) => t.error).forEach((t) => L.push(`- 節點 ${t.node_id} Kev 呼叫失敗：${t.error}`));
        }
        L.push("");
      });
    }

    s.games.forEach((g, gi) => {
      L.push(`## 對戰 ${gi + 1}　結果：${g.outcome ? (g.outcome.result === "win" ? "勝利" : "失敗") + `（共 ${g.outcome.turns} 回合，最終 HP 我${g.outcome.final_hp.a}/隊友${g.outcome.final_hp.b}/龍${g.outcome.final_hp.d}）` : "未結束"}`);
      const st = g.stats;
      L.push(`決策 ${st.decisions} 次，其中 ${st.with_fallback} 次用到 fallback，${st.errors} 次出錯，平均耗時 ${st.avg_ms} ms。`);
      if (Object.keys(st.fallback_by_node).length) {
        L.push("fallback 次數（依節點）：" + Object.entries(st.fallback_by_node).map(([k, c]) => `${k}×${c}`).join("、"));
      }
      L.push("", "| 回合 | 決策前狀態（我/隊友/龍） | 走過的節點 | 出招 | 結算 |", "|---|---|---|---|---|");
      const byTurn = Object.fromEntries(g.game_turns.map((x) => [x.turn, x]));
      g.decisions.forEach((d) => {
        const s0 = d.state;
        const brief = `我${s0.me.hp}(${s0.me.action})/友${s0.ally.hp}(${s0.ally.action})/龍${s0.dragon.hp}(${s0.dragon.action},蓄${s0.dragon.chargeTurns})`;
        const act = d.error ? `${d.applied_action}（錯誤：${d.error}）` : ["無", "閃電", "護盾", "補血"][d.applied_action] + `(${d.applied_action})`;
        const res = byTurn[d.turn] ? byTurn[d.turn].msgs.join(" ") : "";
        L.push(`| ${d.turn} | ${brief} | ${summarizePath(d.path)} | ${act} | ${res || "—"} |`);
      });
      L.push("");
    });

    L.push("---", "## 給 AI 的提醒",
      "請依以上紀錄檢討決策檔：哪些節點常走 fallback、哪些情境選錯招、有沒有浪費護盾或補血。",
      "回覆請**輸出完整的新版 JSON（version 遞增）**，並用一兩句話說明改了什麼。格式請見《02-決策樹規格》。");
    return L.join("\n");
  }

  function gameStats(decisions) {
    const fbByNode = {};
    let withFb = 0, errs = 0, msSum = 0;
    for (const d of decisions) {
      let any = false;
      for (const t of d.path || []) if (t.fallback_used) { any = true; fbByNode[t.node_id] = (fbByNode[t.node_id] || 0) + 1; }
      if (any) withFb++;
      if (d.error) errs++;
      msSum += d.ms || 0;
    }
    return { decisions: decisions.length, with_fallback: withFb, errors: errs,
             avg_ms: decisions.length ? Math.round(msSum / decisions.length) : 0, fallback_by_node: fbByNode };
  }

  // ------------------------------------------------------------------ 執行期（瀏覽器）

  let loaded = null;       // { tree, info, validation }
  let session = null;
  let curGame = null;
  const ui = {};

  function getKevUrl() { return (ui.kevUrl && ui.kevUrl.value.trim()) || DEFAULT_KEV_URL; }
  function makeCaller(offline) {
    if (offline) return async () => { throw new Error("離線模式：不連 Kev"); };
    return root.KevTree.makeKevCaller({ baseUrl: getKevUrl(), timeoutMs: 10000 });
  }

  function hasTree() { return !!loaded; }
  function treeErrors() { return loaded ? loaded.validation.errors : ["尚未上傳決策檔"]; }

  function loadTreeText(text, fileName) {
    let tree;
    try { tree = JSON.parse(text); }
    catch (e) {
      loaded = null; session = null;
      return { ok: false, validation: { errors: [`不是合法的 JSON：${e.message}（常見原因：AI 在 JSON 外多寫了文字、使用了註解、或結尾多逗號）`], warnings: [] } };
    }
    const validation = validateTree(tree);
    const info = { file_name: fileName || "", version: tree && tree.version, goal: tree && tree.goal, game: tree && tree.game };
    loaded = { tree, info, validation };
    session = newSession(info, getKevUrl(), validation);
    curGame = null;
    return { ok: validation.errors.length === 0, validation };
  }

  async function dryRun(state, label, offline) {
    if (!loaded) throw new Error("尚未上傳決策檔");
    const t0 = performance.now();
    const entry = { label, offline: !!offline, state, record: null, error: null, ms: 0 };
    try { entry.record = await root.KevTree.runDecision(loaded.tree, state, makeCaller(offline)); }
    catch (e) { entry.error = String(e.message || e); }
    entry.ms = Math.round(performance.now() - t0);
    if (session) session.dry_runs.push(entry);
    return entry;
  }

  /** 遊戲開始（host / 單機）時呼叫，建立這局的紀錄。 */
  function beginGame() {
    if (!loaded || !session) return;
    session.kev_url = getKevUrl();
    curGame = { started_at: nowIso(), ended_at: null, decisions: [], game_turns: [], outcome: null, stats: null };
    session.games.push(curGame);
    refreshButtons();
  }

  /** 法師 A 自由回合的決策。永遠回傳 0~3（出錯時為 0，並把錯誤記在紀錄裡）。 */
  async function decideForMageA(gs) {
    const state = buildState(gs);
    const entry = { turn: gs.turn, state, path: [], final_action: null, applied_action: 0, error: null, ms: 0 };
    const t0 = performance.now();
    try {
      const rec = await root.KevTree.runDecision(loaded.tree, state, makeCaller(false));
      entry.path = rec.path;
      entry.final_action = rec.final_action;
      const raw = rec.final_action ? rec.final_action.action : undefined;
      const n = typeof raw === "number" ? raw : parseInt(raw, 10);
      if (Number.isInteger(n) && n >= 0 && n <= 3) entry.applied_action = n;
      else entry.error = `final_action 不是合法招式 0~3：${JSON.stringify(rec.final_action)}，改出 0`;
    } catch (e) {
      entry.error = String(e.message || e) + "，改出 0";
    }
    entry.ms = Math.round(performance.now() - t0);
    if (curGame) curGame.decisions.push(entry);
    if (ui.last) {
      ui.last.textContent = `第 ${gs.turn} 回合：${summarizePath(entry.path) || "（無）"} → 出招 ${entry.applied_action}` +
        (entry.error ? `\n❌ ${entry.error}` : "") + `\n耗時 ${entry.ms} ms`;
    }
    return { action: entry.applied_action, entry };
  }

  function onResolve(logEntry, msgs, gs) {
    if (!curGame) return;
    curGame.game_turns.push({
      turn: logEntry.turn,
      pre_hp: { a: logEntry.mageA.hp, b: logEntry.mageB.hp, d: logEntry.dragon.hp },
      actions: { a: logEntry.mageA.action, b: logEntry.mageB.action, d: logEntry.dragon.action },
      post_hp: { a: gs.mageA.hp, b: gs.mageB.hp, d: gs.dragon.hp },
      msgs: msgs.slice(),
    });
  }

  function onGameOver(result, gs) {
    if (!curGame) return;
    curGame.ended_at = nowIso();
    curGame.outcome = { result, turns: gs.turn, final_hp: { a: gs.mageA.hp, b: gs.mageB.hp, d: gs.dragon.hp } };
    curGame.stats = gameStats(curGame.decisions);
    curGame = null;
    refreshButtons();
  }

  function snapshotSession() {
    if (!session) return null;
    // 進行中的對局也補上統計，方便中途匯出
    session.games.forEach((g) => { if (!g.stats) g.stats = gameStats(g.decisions); });
    return session;
  }

  // ------------------------------------------------------------------ UI

  function download(name, text, mime) {
    const blob = new Blob([text], { type: mime || "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  function stamp() { return new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19); }

  function renderValidation(v, extra) {
    const L = [];
    if (extra) L.push(extra);
    if (!v.errors.length && !v.warnings.length) L.push("✅ 驗證通過，沒有警告。");
    v.errors.forEach((m) => L.push("❌ " + m));
    v.warnings.forEach((m) => L.push("⚠️ " + m));
    ui.valid.textContent = L.join("\n");
  }

  function renderDry(entry) {
    const L = [`狀態：${JSON.stringify(entry.state)}`];
    if (entry.error) L.push(`❌ 執行錯誤：${entry.error}`);
    else {
      (entry.record.path || []).forEach((t) => {
        L.push(`\n▸ 節點 ${t.node_id}`);
        L.push(`  問：${t.question_rendered}`);
        L.push(`  Kev 原始：${t.kev_raw_output ? JSON.stringify(t.kev_raw_output) : "（無）"}`);
        L.push(`  答案：${JSON.stringify(t.answer)}　信心：${t.confidence === null ? "—" : Number(t.confidence).toFixed(3)}　${t.fallback_used ? "⚠️ 用了 fallback" : "OK"}${t.error ? "　錯誤：" + t.error : ""}`);
      });
      L.push(`\n最終動作：${JSON.stringify(entry.record.final_action)}　耗時 ${entry.ms} ms`);
    }
    ui.dryOut.textContent = L.join("\n");
  }

  function refreshButtons() {
    const on = !!session;
    ui.dlJson.disabled = !on; ui.dlMd.disabled = !on; ui.dry.disabled = !loaded;
    const g = session ? session.games.length : 0;
    ui.sessionInfo.textContent = on ? `本次紀錄：已含 ${session.dry_runs.length} 次試跑、${g} 場對戰` : "上傳決策檔後開始累積紀錄";
  }

  function el(tag, attrs, html) {
    const e = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (html !== undefined) e.innerHTML = html;
    return e;
  }

  function initUI(getGs) {
    const style = el("style", null, `
      .tk-pre{white-space:pre-wrap;word-break:break-all;font-size:12px;line-height:1.5;background:rgba(0,0,0,.25);
        border-radius:8px;padding:8px;max-height:220px;overflow:auto;margin:6px 0;min-height:1.5em}
      .tk-step{font-weight:700;margin:12px 0 4px}
      .tk-row{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:4px 0}
      .tk-row a,.tk-row button{font-size:13px}
      .tk-dl{display:inline-block;padding:6px 10px;border-radius:8px;background:rgba(255,255,255,.12);color:inherit;text-decoration:none}
      .tk-warn{color:#ffb454;font-size:12px}
      textarea.tk-state{width:100%;min-height:110px;font-family:monospace;font-size:12px}`);
    document.head.appendChild(style);

    const card = el("details", { class: "dashboard-card" });
    card.innerHTML = `
      <summary>🌳 決策檔（外部 AI）</summary>
      <div class="dashboard-stack">
        <div class="tk-step">① 下載給 AI 的檔案</div>
        <div class="tk-row">
          <a class="tk-dl" href="ai-kit/01-遊戲介紹.md" download>📘 遊戲介紹</a>
          <a class="tk-dl" href="ai-kit/02-決策樹規格.md" download>📐 決策樹規格</a>
          <a class="tk-dl" href="ai-kit/example-tree.json" download>🌱 範例決策檔</a>
        </div>
        <div class="file-hint">把前兩個檔案（範例可選）丟給你的 AI，請它「輸出一份決策檔 JSON」。</div>

        <div class="tk-step">② 上傳決策檔 + 驗證</div>
        <div class="tk-row">
          <button type="button" class="upload-btn" id="tk-upload">📄 上傳 .json</button>
          <input type="file" id="tk-file" accept=".json,application/json" style="display:none">
          <span class="file-hint" id="tk-name">未上傳</span>
        </div>
        <pre class="tk-pre" id="tk-valid">（尚未上傳）</pre>

        <div class="tk-step">③ Kev 連線</div>
        <div class="tk-row">
          <input id="tk-kev" type="text" style="flex:1;min-width:200px" value="${DEFAULT_KEV_URL}">
          <button type="button" id="tk-ping">測試連線</button>
        </div>
        <div class="file-hint" id="tk-kev-status">Kev 在 labs 內網（Tailscale）；你的瀏覽器要在同一個 Tailscale 網路上。</div>
        <div class="tk-warn" id="tk-mixed"></div>

        <div class="tk-step">④ 試跑除錯（單一狀態，不開局）</div>
        <div class="tk-row">
          <select id="tk-preset" style="flex:1;min-width:160px"></select>
          <button type="button" id="tk-load-cur">帶入目前遊戲狀態</button>
        </div>
        <textarea class="tk-state" id="tk-state" spellcheck="false"></textarea>
        <div class="tk-row">
          <label><input type="checkbox" id="tk-offline"> 不連 Kev（看 fallback 路徑）</label>
          <button type="button" id="tk-dry">▶ 試跑</button>
        </div>
        <pre class="tk-pre" id="tk-dry-out">（尚未試跑）</pre>

        <div class="tk-step">⑤ 對戰</div>
        <div class="file-hint">在「角色設定」把<b>法師 A</b> 操作模式改成「決策樹」，按「戰鬥開始」。最近一次決策：</div>
        <pre class="tk-pre" id="tk-last">（尚無）</pre>

        <div class="tk-step">⑥ 下載執行結果，丟回給 AI 討論優化</div>
        <div class="tk-row">
          <button type="button" id="tk-dl-md" disabled>⬇ 紀錄 .md（建議貼給 AI）</button>
          <button type="button" id="tk-dl-json" disabled>⬇ 紀錄 .json</button>
        </div>
        <div class="file-hint" id="tk-session">上傳決策檔後開始累積紀錄</div>
      </div>`;

    const panel = document.querySelector(".dashboard-panel");
    const anchor = [...panel.querySelectorAll("details.dashboard-card")].find((d) => d.querySelector("summary") && d.querySelector("summary").textContent.includes("連線對戰"));
    panel.insertBefore(card, anchor || null);

    const $ = (id) => card.querySelector("#" + id);
    ui.valid = $("tk-valid"); ui.dryOut = $("tk-dry-out"); ui.last = $("tk-last"); ui.kevUrl = $("tk-kev");
    ui.dry = $("tk-dry"); ui.dlJson = $("tk-dl-json"); ui.dlMd = $("tk-dl-md"); ui.sessionInfo = $("tk-session");

    // Kev URL 記憶
    try { const saved = localStorage.getItem("mage-dragon-kev-url"); if (saved) ui.kevUrl.value = saved; } catch (_) {}
    ui.kevUrl.addEventListener("change", () => { try { localStorage.setItem("mage-dragon-kev-url", ui.kevUrl.value.trim()); } catch (_) {} checkMixed(); });
    function checkMixed() {
      const https = location.protocol === "https:", http = /^http:\/\//i.test(getKevUrl()) && !/^http:\/\/(localhost|127\.)/i.test(getKevUrl());
      $("tk-mixed").textContent = https && http ? "⚠️ 本頁是 https，瀏覽器會擋下對 http:// 位址的請求（mixed content）。請改用本機開啟（file:// 或 http://localhost）。" : "";
    }
    checkMixed();

    $("tk-ping").addEventListener("click", async () => {
      const s = $("tk-kev-status"); s.textContent = "連線中…";
      const t0 = performance.now();
      try {
        const r = await root.KevTree.makeKevCaller({ baseUrl: getKevUrl(), timeoutMs: 8000 })("{}", { q: { type: "noul", instructions: "連線測試：1+1=2 是否正確？" } });
        s.textContent = `✅ 連線成功（${Math.round(performance.now() - t0)} ms，model=${r.model || "?"}）`;
      } catch (e) { s.textContent = `❌ 連線失敗：${e.message || e}（確認 Tailscale 已連線、網址正確）`; }
    });

    // 上傳
    $("tk-upload").addEventListener("click", () => $("tk-file").click());
    $("tk-file").addEventListener("change", () => {
      const f = $("tk-file").files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = (e) => {
        const r = loadTreeText(String(e.target.result), f.name);
        $("tk-name").textContent = f.name + (r.ok ? "" : "（有錯誤）");
        renderValidation(r.validation, loaded ? `version=${loaded.info.version}　goal=${loaded.info.goal}` : "");
        refreshButtons();
      };
      reader.readAsText(f, "utf-8");
      $("tk-file").value = "";
    });

    // 試跑
    const presetSel = $("tk-preset");
    Object.keys(PRESETS).forEach((k) => presetSel.appendChild(el("option", { value: k }, k)));
    const fillPreset = () => { $("tk-state").value = JSON.stringify(presetToState(PRESETS[presetSel.value]), null, 2); };
    presetSel.addEventListener("change", fillPreset); fillPreset();
    $("tk-load-cur").addEventListener("click", () => {
      const gs = getGs();
      if (!gs || !gs.turn) { ui.dryOut.textContent = "目前還沒有進行中的遊戲狀態。"; return; }
      $("tk-state").value = JSON.stringify(buildState(gs), null, 2);
    });
    ui.dry.addEventListener("click", async () => {
      let state;
      try { state = JSON.parse($("tk-state").value); } catch (e) { ui.dryOut.textContent = "❌ 狀態 JSON 格式錯誤：" + e.message; return; }
      ui.dryOut.textContent = "執行中…";
      const entry = await dryRun(state, presetSel.value, $("tk-offline").checked);
      renderDry(entry); refreshButtons();
    });

    // 下載
    ui.dlMd.addEventListener("click", () => { const s = snapshotSession(); if (s) download(`mage-dragon-run-${stamp()}.md`, sessionToMarkdown(s), "text/markdown;charset=utf-8"); });
    ui.dlJson.addEventListener("click", () => { const s = snapshotSession(); if (s) download(`mage-dragon-run-${stamp()}.json`, JSON.stringify(s, null, 2), "application/json"); });

    refreshButtons();
  }

  return {
    // 純函式（Node 也可用）
    STATE_FIELDS, PRESETS, presetToState, buildState, validateTree, sessionToMarkdown, gameStats, loadTreeText,
    // 執行期
    initUI, hasTree, treeErrors, beginGame, decideForMageA, onResolve, onGameOver, dryRun, snapshotSession,
  };
});
