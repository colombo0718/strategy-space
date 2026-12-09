/* ============================================================
 * Shadow Protocol — 關卡資料（campaign registry）
 * ------------------------------------------------------------
 * 同一份 schema 通吃三種用途：
 *   1) 官方關卡（本檔 CAMPAIGN，鍵 "ch-lv"）
 *   2) 佈防模式：編輯器匯出同 schema 的 JSON
 *   3) 攻城篇 PvP：交換同 schema 的 JSON（分享碼）
 * 安全係數評估器(BFS) 也直接吃這個格式。
 *
 * ── LEVEL SCHEMA ─────────────────────────────────────────────
 * {
 *   ch, lv          : 章、關 (int)
 *   name            : 關卡名 (string)
 *   grid            : { cols, rows }                     // 格子數
 *   ninja           : { x, y, dir }                      // 起點；dir 0=E 2=S 4=W 6=N（8向 r）
 *   data            : [ { x, y }, ... ]                  // 要偷的資料卷軸（全拿到=攻破）
 *   exit            : { x, y } | null                    // 脫身點；null=拿到資料即勝
 *   walls           : [ [x,y], ... ]                     // 防火牆（擋人擋光）
 *   bulbs           : [ { x, y, r }, ... ]               // 燈泡=區域監控；r=光半徑(受牆遮)
 *   lasers          : [ { x, y, dir }, ... ]             // 手電筒=定向感應；一格寬長束，撞牆止
 *   guards          : [ { x, y, dir, type, path?, fov } ]// type: "sleep"|"patrol"; fov:{angle,range}
 *   tools           : { packet, smoke }                  // 給玩家幾個 惡意封包 / 煙霧彈
 *   limits          : { sends }                          // 指令篇可發送指令的次數；沒有＝不限（不限時一次一個動作＝直控）
 *   hint            : string                             // 匿名線人的關卡提示（點到為止、不給答案）
 *   keys / locks    : [ { x, y, id } ]                   // 鑰匙與鎖，id 相同才開；一鑰一鎖，取得後鑰匙保留（id 1/2/3＝黃/青/粉）
 *   惡意封包        : 朝面向射出、射程 5 格，命中第一盞未癱瘓的燈泡使其熄滅；被牆或未解鎖的鎖擋住；每次破壞算 1 步
 * }
 * 座標：左上為 (0,0)，x 向右、y 向下（與 MagicaVoxel 無關，純 2D 格）。
 * ============================================================ */

/* ── CH.1 舊版關卡歸檔（2026-07-30 換版前）────────────────────
 * 舊版純靠「燈泡數量遞增」堆難度、牆體到 1-9 才出現，會議紀錄已定調
 * 「能通但不好玩」。新版依 notes/SP_關卡設計方法論.md 的原型庫+
 * 教學遞進重製，見下方 CAMPAIGN。若要復原，把這段貼回 CAMPAIGN 即可。
 *
"1-1": {"ch": 1, "lv": 1, "name": "初入核心網格", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 7, "dir": 0}, "data": [{"x": 4, "y": 5}], "exit": null, "walls": [], "bulbs": [{"x": 8, "y": 2, "r": 2}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 5},
"1-2": {"ch": 1, "lv": 2, "name": "繞過探照", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 7, "dir": 0}, "data": [{"x": 7, "y": 6}], "exit": null, "walls": [], "bulbs": [{"x": 5, "y": 3, "r": 2}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 7},
"1-3": {"ch": 1, "lv": 3, "name": "上行迴避", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 7, "dir": 0}, "data": [{"x": 8, "y": 4}], "exit": null, "walls": [], "bulbs": [{"x": 7, "y": 0, "r": 2}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 10},
"1-4": {"ch": 1, "lv": 4, "name": "雙燈夾道", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 7, "dir": 0}, "data": [{"x": 8, "y": 4}], "exit": null, "walls": [], "bulbs": [{"x": 4, "y": 5, "r": 2}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 12},
"1-5": {"ch": 1, "lv": 5, "name": "之字廊", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 7, "dir": 0}, "data": [{"x": 10, "y": 1}], "exit": null, "walls": [], "bulbs": [{"x": 4, "y": 1, "r": 2}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 15},
"1-6": {"ch": 1, "lv": 6, "name": "光網初現", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 7, "dir": 0}, "data": [{"x": 9, "y": 4}], "exit": null, "walls": [], "bulbs": [{"x": 7, "y": 8, "r": 2}, {"x": 5, "y": 4, "r": 2}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 17},
"1-7": {"ch": 1, "lv": 7, "name": "回旋滲透", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 7, "dir": 0}, "data": [{"x": 9, "y": 5}], "exit": null, "walls": [], "bulbs": [{"x": 3, "y": 4, "r": 2}, {"x": 7, "y": 7, "r": 2}, {"x": 8, "y": 0, "r": 2}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 20},
"1-8": {"ch": 1, "lv": 8, "name": "三燈交叉", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 7, "dir": 0}, "data": [{"x": 8, "y": 6}], "exit": null, "walls": [], "bulbs": [{"x": 4, "y": 7, "r": 2}, {"x": 3, "y": 3, "r": 2}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 22},
"1-9": {"ch": 1, "lv": 9, "name": "迷光甬道", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 7, "dir": 0}, "data": [{"x": 9, "y": 0}], "exit": null, "walls": [[6, 7], [7, 7], [8, 7], [9, 1], [9, 7], [10, 1]], "bulbs": [{"x": 3, "y": 5, "r": 2}, {"x": 9, "y": 3, "r": 2}, {"x": 2, "y": 4, "r": 2}, {"x": 3, "y": 4, "r": 2}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 25},
"1-10": {"ch": 1, "lv": 10, "name": "核心突入", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 7, "dir": 0}, "data": [{"x": 8, "y": 5}], "exit": null, "walls": [[5, 1], [5, 7], [6, 1], [6, 3], [6, 5], [6, 6], [6, 7], [7, 1], [7, 3], [7, 7], [8, 1], [8, 2], [8, 3], [8, 4], [9, 3], [9, 4], [9, 5], [9, 6]], "bulbs": [{"x": 5, "y": 6, "r": 2}, {"x": 7, "y": 2, "r": 2}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 27},
 * ──────────────────────────────────────────────────────────── */

/* ── 2026-11-19 換版前的 CAMPAIGN（CH.1 十關，要復原貼回即可）────────

const CAMPAIGN = {

  "1-1": {"ch": 1, "lv": 1, "name": "基礎覺察", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 4, "y": 0, "dir": 0}, "data": [{"x": 4, "y": 8}], "exit": null, "walls": [], "bulbs": [{"x": 6, "y": 4, "r": 2}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 10},

  "1-2": {"ch": 1, "lv": 2, "name": "貼牆繞光", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 0, "y": 4, "dir": 0}, "data": [{"x": 9, "y": 6}], "exit": null, "walls": [[5, 3], [5, 4]], "bulbs": [{"x": 5, "y": 2, "r": 4}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 11},

  "1-3": {"ch": 1, "lv": 3, "name": "光縫定位", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 0, "y": 8, "dir": 0}, "data": [{"x": 10, "y": 6}], "exit": null, "walls": [[0, 4], [1, 4], [2, 4], [3, 4], [4, 4], [7, 4], [8, 4], [9, 4], [10, 4]], "bulbs": [{"x": 9, "y": 1, "r": 8}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 12},

  "1-4": {"ch": 1, "lv": 4, "name": "長牆盲道", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 0, "y": 0, "dir": 0}, "data": [{"x": 5, "y": 8}], "exit": null, "walls": [[6, 0], [6, 1], [6, 2], [6, 3], [6, 4], [6, 5], [6, 6], [6, 7], [6, 8]], "bulbs": [{"x": 9, "y": 4, "r": 9}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 13},

  "1-5": {"ch": 1, "lv": 5, "name": "雙燈範圍", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 5, "y": 0, "dir": 0}, "data": [{"x": 2, "y": 8}], "exit": null, "walls": [], "bulbs": [{"x": 2, "y": 1, "r": 2}, {"x": 4, "y": 5, "r": 2}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 15},

  "1-6": {"ch": 1, "lv": 6, "name": "走廊回音", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 7, "y": 0, "dir": 0}, "data": [{"x": 0, "y": 4}], "exit": null, "walls": [[3, 2], [3, 3], [3, 4], [3, 5], [3, 6], [6, 0], [6, 1], [6, 2], [6, 3]], "bulbs": [{"x": 2, "y": 2, "r": 2}, {"x": 5, "y": 2, "r": 2}, {"x": 9, "y": 6, "r": 2}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 17},

  "1-7": {"ch": 1, "lv": 7, "name": "雙燈夾擊", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 5, "y": 0, "dir": 0}, "data": [{"x": 4, "y": 8}], "exit": null, "walls": [], "bulbs": [{"x": 2, "y": 2, "r": 3}, {"x": 7, "y": 5, "r": 2}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 19},

  "1-8": {"ch": 1, "lv": 8, "name": "三角覺察", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 9, "y": 8, "dir": 0}, "data": [{"x": 0, "y": 4}], "exit": null, "walls": [[5, 1], [5, 2], [5, 3], [5, 4], [5, 5], [5, 6]], "bulbs": [{"x": 2, "y": 6, "r": 2}, {"x": 6, "y": 7, "r": 2}, {"x": 9, "y": 1, "r": 2}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 21},

  "1-9": {"ch": 1, "lv": 9, "name": "假安全轉角", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 0, "y": 0, "dir": 0}, "data": [{"x": 9, "y": 1}], "exit": null, "walls": [[3, 3], [3, 4], [3, 5], [3, 6], [4, 6], [5, 6], [6, 6]], "bulbs": [{"x": 4, "y": 4, "r": 5}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 24},

  "1-10": {"ch": 1, "lv": 10, "name": "核心考核", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 8, "y": 0, "dir": 0}, "data": [{"x": 0, "y": 0}], "exit": null, "walls": [[3, 3], [3, 4], [3, 5], [3, 6], [4, 6], [5, 6], [6, 6]], "bulbs": [{"x": 4, "y": 4, "r": 5}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 26},

};

── */

const CAMPAIGN = {
  "1-1": {"ch": 1, "lv": 1, "name": "初次潛入", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 2, "dir": 0}, "data": [{"x": 9, "y": 6}], "exit": null, "walls": [], "bulbs": [], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 12, "hint": "任務：偷走右下角的機密卷軸。先看觀測資訊，知道自己在哪、面向哪，再排指令。"},
  "1-2": {"ch": 1, "lv": 2, "name": "繞過防火牆", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 4, "dir": 0}, "data": [{"x": 9, "y": 4}], "exit": null, "walls": [[5, 0], [5, 1], [5, 2], [5, 3], [5, 4], [5, 5], [5, 6], [5, 7]], "bulbs": [], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 16, "hint": "牆是防火牆，直走會撞牆。看看牆的盡頭在哪裡，繞過去。"},
  "1-3": {"ch": 1, "lv": 3, "name": "規則缺口", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 6, "dir": 0}, "data": [{"x": 9, "y": 6}], "exit": null, "walls": [[5, 0], [5, 1], [5, 3], [5, 4], [5, 5], [5, 6], [5, 7], [5, 8]], "bulbs": [], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 16, "limits": {"sends": 5}, "hint": "防火牆不會整面封死，不然合法的人也進不來。找找牆上的缺口，那就是入口。"},
  "1-4": {"ch": 1, "lv": 4, "name": "誘餌缺口", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 1, "dir": 0}, "data": [{"x": 9, "y": 7}], "exit": null, "walls": [[5, 0], [5, 1], [5, 3], [5, 4], [6, 4], [7, 4], [8, 4], [9, 4], [10, 4], [5, 5], [5, 7], [5, 8]], "bulbs": [], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 14, "limits": {"sends": 5}, "hint": "有兩個缺口，近的那個不一定通到資料。先看清楚哪個缺口後面有路。"},
  "1-5": {"ch": 1, "lv": 5, "name": "雙層防火牆", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 2, "dir": 0}, "data": [{"x": 9, "y": 6}], "exit": null, "walls": [[3, 0], [7, 0], [3, 1], [7, 1], [3, 2], [3, 3], [7, 3], [3, 4], [7, 4], [3, 5], [7, 5], [7, 6], [3, 7], [7, 7], [3, 8], [7, 8]], "bulbs": [], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 20, "limits": {"sends": 5}, "hint": "兩道防火牆，缺口位置不一樣。先通過一道，再找下一道的缺口。"},
  "1-6": {"ch": 1, "lv": 6, "name": "第一把鑰匙", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 4, "dir": 0}, "data": [{"x": 8, "y": 4}], "exit": null, "walls": [[4, 0], [4, 1], [4, 2], [4, 3], [4, 5], [4, 6], [4, 7], [4, 8]], "bulbs": [], "lasers": [], "guards": [], "keys": [{"x": 0, "y": 7, "id": 1}], "locks": [{"x": 4, "y": 4, "id": 1}], "tools": {"packet": 0, "smoke": 0}, "minSteps": 15, "limits": {"sends": 3}, "hint": "門鎖要用同色的鑰匙才打得開，圓點同色就是一對。先去拿鑰匙，再回來開門。"},
  "1-7": {"ch": 1, "lv": 7, "name": "鑰匙在對面", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 7, "dir": 0}, "data": [{"x": 9, "y": 7}], "exit": null, "walls": [[5, 0], [5, 1], [5, 2], [5, 3], [0, 4], [1, 4], [2, 4], [3, 4], [5, 4], [5, 5], [5, 6], [5, 8]], "bulbs": [], "lasers": [], "guards": [], "keys": [{"x": 3, "y": 0, "id": 1}], "locks": [{"x": 5, "y": 7, "id": 1}], "tools": {"packet": 0, "smoke": 0}, "minSteps": 24, "limits": {"sends": 3}, "hint": "鑰匙在牆的另一邊，要先繞過去拿，再回頭開門。"},
  "1-8": {"ch": 1, "lv": 8, "name": "兩道門兩把鑰匙", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 4, "dir": 0}, "data": [{"x": 9, "y": 4}], "exit": null, "walls": [[3, 0], [7, 0], [3, 1], [7, 1], [3, 2], [7, 2], [3, 3], [7, 3], [3, 5], [7, 5], [3, 6], [7, 6], [3, 7], [7, 7], [3, 8], [7, 8]], "bulbs": [], "lasers": [], "guards": [], "keys": [{"x": 6, "y": 2, "id": 2}, {"x": 0, "y": 7, "id": 1}], "locks": [{"x": 3, "y": 4, "id": 1}, {"x": 7, "y": 4, "id": 2}], "tools": {"packet": 0, "smoke": 0}, "minSteps": 20, "limits": {"sends": 3}, "hint": "第二把鑰匙藏在第一道門的裡面：拿到一把憑證，才進得去下一個地方，這叫橫向移動。"},
  "1-9": {"ch": 1, "lv": 9, "name": "選對鑰匙", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 4, "dir": 0}, "data": [{"x": 9, "y": 6}], "exit": null, "walls": [[5, 0], [5, 1], [5, 3], [5, 4], [6, 4], [7, 4], [8, 4], [9, 4], [10, 4], [5, 5], [5, 7], [5, 8]], "bulbs": [], "lasers": [], "guards": [], "keys": [{"x": 1, "y": 2, "id": 1}, {"x": 4, "y": 8, "id": 2}], "locks": [{"x": 5, "y": 2, "id": 1}, {"x": 5, "y": 6, "id": 2}], "tools": {"packet": 0, "smoke": 0}, "minSteps": 14, "limits": {"sends": 3}, "hint": "兩把鑰匙、兩道門，但只有一道門後面有資料。想想哪一把才有用。"},
  "1-10": {"ch": 1, "lv": 10, "name": "核心機房", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 0, "y": 4, "dir": 0}, "data": [{"x": 5, "y": 4}], "exit": null, "walls": [[2, 1], [3, 1], [4, 1], [5, 1], [6, 1], [7, 1], [8, 1], [2, 2], [8, 2], [2, 3], [4, 3], [6, 3], [8, 3], [2, 4], [4, 4], [6, 4], [8, 4], [2, 5], [4, 5], [5, 5], [6, 5], [8, 5], [2, 6], [8, 6], [2, 7], [3, 7], [4, 7], [6, 7], [7, 7], [8, 7]], "bulbs": [], "lasers": [], "guards": [], "keys": [{"x": 3, "y": 2, "id": 2}, {"x": 0, "y": 8, "id": 1}], "locks": [{"x": 5, "y": 3, "id": 2}, {"x": 5, "y": 7, "id": 1}], "tools": {"packet": 0, "smoke": 0}, "minSteps": 21, "limits": {"sends": 3}, "hint": "核心機房：外面有一把鑰匙，房間裡還有一把。照順序，一層一層進去。"},
  "2-1": {"ch": 2, "lv": 1, "name": "第一盞燈", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 4, "dir": 0}, "data": [{"x": 9, "y": 4}], "exit": null, "walls": [], "bulbs": [{"x": 5, "y": 4, "r": 2}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 14, "limits": {"sends": 3}, "hint": "黃色的光區是監控，踩進去就會被發現。繞開它。"},
  "2-2": {"ch": 2, "lv": 2, "name": "牆影", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 1, "dir": 0}, "data": [{"x": 9, "y": 7}], "exit": null, "walls": [[2, 3], [3, 3], [4, 3], [5, 3], [6, 3], [7, 3], [8, 3]], "bulbs": [{"x": 6, "y": 5, "r": 3}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 16, "limits": {"sends": 3}, "hint": "牆會擋住光，牆後面的陰影是安全的。沿著陰影走。"},
  "2-3": {"ch": 2, "lv": 3, "name": "雙燈夾道", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 4, "dir": 0}, "data": [{"x": 9, "y": 4}], "exit": null, "walls": [], "bulbs": [{"x": 3, "y": 1, "r": 2}, {"x": 7, "y": 7, "r": 2}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 8, "limits": {"sends": 3}, "hint": "兩盞燈中間有一條沒被照到的縫，找到它。"},
  "2-4": {"ch": 2, "lv": 4, "name": "門口的燈", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 4, "dir": 0}, "data": [{"x": 8, "y": 4}], "exit": null, "walls": [[4, 0], [4, 1], [4, 2], [4, 4], [4, 5], [4, 6], [4, 8]], "bulbs": [{"x": 5, "y": 4, "r": 2}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 13, "limits": {"sends": 3}, "hint": "燈就守在門口，這條路被監控住了。看看有沒有別的入口。"},
  "2-5": {"ch": 2, "lv": 5, "name": "縱深防禦", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 1, "dir": 0}, "data": [{"x": 9, "y": 7}], "exit": null, "walls": [[3, 0], [7, 0], [3, 1], [3, 2], [3, 3], [7, 3], [3, 4], [7, 4], [3, 7], [7, 7], [3, 8], [7, 8]], "bulbs": [{"x": 7, "y": 5, "r": 2}], "lasers": [], "guards": [], "tools": {"packet": 0, "smoke": 0}, "minSteps": 22, "limits": {"sends": 3}, "hint": "一道牆、一盞燈。先分清楚哪些格子在光裡，再選路。"},
  "2-6": {"ch": 2, "lv": 6, "name": "第一發封包", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 4, "dir": 0}, "data": [{"x": 9, "y": 4}], "exit": null, "walls": [[5, 0], [5, 1], [5, 2], [5, 3], [5, 5], [5, 6], [5, 7], [5, 8]], "bulbs": [{"x": 6, "y": 4, "r": 2}], "lasers": [], "guards": [], "keys": [], "locks": [], "tools": {"packet": 1, "smoke": 0}, "minSteps": 9, "limits": {"sends": 2}, "hint": "你有一個惡意封包（S 破壞）。燈擋住了路，用封包把它癱瘓再通過。"},
  "2-7": {"ch": 2, "lv": 7, "name": "只有一發", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 6, "dir": 0}, "data": [{"x": 8, "y": 6}], "exit": null, "walls": [[5, 0], [5, 1], [5, 3], [5, 4], [5, 5], [5, 7], [5, 8]], "bulbs": [{"x": 6, "y": 2, "r": 2}, {"x": 6, "y": 6, "r": 2}], "lasers": [], "guards": [], "keys": [], "locks": [], "tools": {"packet": 1, "smoke": 0}, "minSteps": 8, "limits": {"sends": 2}, "hint": "有兩盞燈，卻只有一發封包。想想打哪一盞比較划算。"},
  "2-8": {"ch": 2, "lv": 8, "name": "角度", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 4, "dir": 0}, "data": [{"x": 9, "y": 4}], "exit": null, "walls": [[3, 0], [3, 1], [3, 2], [3, 3], [3, 5], [3, 6], [3, 7], [3, 8]], "bulbs": [{"x": 7, "y": 2, "r": 2}], "lasers": [], "guards": [], "keys": [], "locks": [], "tools": {"packet": 1, "smoke": 0}, "minSteps": 10, "limits": {"sends": 2}, "hint": "燈藏在牆後面，隔著牆打不到。換個位置，面向它再破壞。"},
  "2-9": {"ch": 2, "lv": 9, "name": "鑰匙與封包", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 6, "dir": 0}, "data": [{"x": 9, "y": 4}], "exit": null, "walls": [[5, 0], [5, 1], [5, 2], [5, 3], [5, 5], [5, 6], [5, 7], [5, 8]], "bulbs": [{"x": 2, "y": 2, "r": 2}], "lasers": [], "guards": [], "keys": [{"x": 1, "y": 1, "id": 1}], "locks": [{"x": 5, "y": 4, "id": 1}], "tools": {"packet": 1, "smoke": 0}, "minSteps": 19, "limits": {"sends": 2}, "hint": "鑰匙被燈照著，拿不到。先用封包癱瘓這盞燈，再拿鑰匙去開門。"},
  "2-10": {"ch": 2, "lv": 10, "name": "主機核心", "grid": {"cols": 11, "rows": 9}, "ninja": {"x": 1, "y": 4, "dir": 0}, "data": [{"x": 9, "y": 4}], "exit": null, "walls": [[5, 0], [5, 1], [5, 2], [5, 3], [5, 5], [5, 6], [5, 7], [5, 8]], "bulbs": [{"x": 8, "y": 4, "r": 2}, {"x": 2, "y": 7, "r": 1}], "lasers": [], "guards": [], "keys": [{"x": 1, "y": 7, "id": 1}], "locks": [{"x": 5, "y": 4, "id": 1}], "tools": {"packet": 2, "smoke": 0}, "minSteps": 18, "limits": {"sends": 1}, "hint": "有兩發封包：一發給鑰匙旁的燈，一發給資料旁的燈。順序別搞錯。"},
};
if (typeof module !== "undefined") module.exports = CAMPAIGN;
