# vendor/：第三方函式庫（固定版本、放在本地）

| 檔案 | 版本 | 來源 | 授權 |
|---|---|---|---|
| `konva-9.3.22.min.js` | Konva 9.3.22 | https://cdn.jsdelivr.net/npm/konva@9.3.22/konva.min.js | MIT |
| `blockly-13.5.0.min.js` | Blockly 13.5.0 | https://unpkg.com/blockly@13.5.0/blockly.min.js | Apache-2.0 |

**為什麼放在本地**：
- 學校網路、離線的 Chromebook 也要能玩（書籍版的工程約束），不能依賴外部網站。
- 原本 Blockly 的網址沒有鎖版本（`unpkg.com/blockly/…` 會解析成「最新版」），對方升版可能悄悄改壞遊戲。
- 回歸測試（`tools/regress.py`）不會因為外部網站卡頓而無故失敗。

升級函式庫：下載新版本放進來、改檔名與本表、改三個頁面的 `<script src>`，再跑 `python tools/regress.py`。
