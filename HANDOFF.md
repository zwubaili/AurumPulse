# AurumPulse 开发交接文档（HANDOFF）

> 本文档用于跨对话框交接及多电脑同步开发。**不包含任何个人持仓、预警或隐私数据**，可安全提交至 GitHub `dev` 分支。

---

## 1. 项目概览

- **项目名称**：AurumPulse（本地黄金实时行情、持仓收益、价格预警与 Chrome 扩展终端）
- **技术栈**：Python 3 标准库（`http.server` + `sqlite3` + `urllib`）+ 原生 HTML/CSS/Canvas + Chrome Extension（Manifest V3）
- **本地服务地址**：`http://127.0.0.1:8765`
- **GitHub 仓库**：`https://github.com/zwubaili/AurumPulse`
  - `main` 分支：当前对外发布版 `v1.4.0`（`updater.py` 仅检查 `releases/latest`）
  - `dev` 分支：当前开发分支（最新提交 `a76b0ad`），**未合并至 `main`，未发布新 Release**

---

## 2. 本阶段已完成功能

### 2.1 国内黄金三层行情与自动/手动常驻切换（解决盘间/周末“休市中”）
- **后端**（`server.py`）：
  - 新增 `settings` 表（`get_setting` / `set_setting`），持久化 `preferred_source`（`auto` | `au9999` | `czbank` | `xau_cny`）。
  - 接入 **浙商银行积存金**（京东金融公开接口 `latestPrice`，3 秒超时，连续失败 2 次触发 5 分钟熔断冷却）。
  - 完善交易时段判定（`get_market_status`）：
    - 上金所 `Au99.99`：`09:00-11:30`、`13:30-15:30`、`20:00-02:30`（细化展示 `午休 13:30开`、`盘间休市 20:00开`、`休市 09:00开`、`周末休市`）
    - 浙商积存金：周一 `07:00` – 周六 `04:00`
    - 国际 `XAU/USD`：周一 `06:00` – 周六 `05:00`
  - `/api/market` 新增 `platform` 字段（含 `preferred_source`、`active_source`、`source_label`、`short_badge`、`switch_reason`、`active_quote`、`sources_health`、`switch_logs`）；平台切换瞬间跳过预警误触发。
  - 新增 `/api/platform`（`GET`/`POST`）接口用于查询与切换首选行情源。
  - `/api/portfolio` 改为按当前生效平台价格（`platform.active_quote.price`）实时计算持仓盈亏。
- **前端**（`static/index.html`, `static/styles.css`, `static/app.js`）：
  - 国内金价卡片新增 4 段式平台切换器（`智能自动` / `AU9999` / `浙商积存` / `国际折合`）及切换原因提示。
  - 静态资源引用已带 `?v=3` 防止浏览器强缓存旧样式/脚本。

### 2.2 历史 K 线图表升级
- **后端**：新增 `/api/kline?symbol=...&range=...`（10 分钟缓存）：
  - `24h`：读取本地 SQLite `price_history`
  - `7d`：新浪 `AU0` 60 分钟 K 线
  - `30d` / `1y`：新浪 `AU0` / `XAU` 日 K 线
- **前端**：
  - 图表头部支持周期切换（`24H / 7天 / 30天 / 1年`，默认 `30d`）与标的切换（`国内 (元/克)` / `国际折合 (元/克)` / `XAU/USD`）。
  - Canvas 图表叠加绘制：持仓均价虚线（金色）、已启用预警线（紫色）、区间最高/最低价标注。

### 2.3 Chrome 扩展同步
- `chrome-extension/background.js`、`chrome-extension/content.js`：
  - 扩展工具栏徽章（Badge）、弹窗（Popup）与网页悬浮条统一读取 `market.platform.active_quote`，同步显示当前生效平台价格与简称（`AU9999` / `浙商` / `折合`）。

### 2.4 “记一笔”表单重构
- 将原单行 8 输入框重构为两行分组布局：买入/卖出切换按钮、`填现价` 快捷按钮、清晰标签输入框，以及实时 `本笔金额 ¥xxx.xx` 预览。

### 2.5 断网/超时兜底修复
- 修复了新浪接口偶发超时时回落到硬编码演示价（`$2668.40 / ¥621.9`）并污染 `price_history` 的问题：
  - 现改为复用最近一次实时缓存（标记 `live: False`）。
  - 非实时数据不再写入 `price_history`，也不触发价格预警。

---

## 3. 新电脑 / 新环境同步与启动指南

1. **拉取代码并切换到 `dev` 分支**：
   ```bash
   git clone https://github.com/zwubaili/AurumPulse.git
   cd AurumPulse
   git checkout dev
   ```
2. **启动本地服务**：
   - Windows 后台无窗口启动：双击 `start_silent.vbs`
   - 或命令行前台调试：`python server.py`
   - 浏览器访问：`http://127.0.0.1:8765`
3. **加载 / 刷新 Chrome 扩展**：
   - 打开 `chrome://extensions/` → 开启“开发者模式” → “加载已解压的扩展程序” → 选择项目内的 `chrome-extension` 目录。
   - 若已加载过扩展，拉取新代码后点击扩展卡片上的**刷新按钮**即可。
4. **个人数据说明**：
   - `gold_app.db` 已在 `.gitignore` 中排除，不会随 GitHub 同步。
   - 首次在新电脑启动会自动生成空库；如需迁移旧电脑的持仓与预警记录，手动拷贝 `gold_app.db` 到项目根目录即可。

---

## 4. 待办与可选优化（Backlog）

- [ ] **图表交互增强**：Canvas 图表增加鼠标悬停十字准星与 Tooltip（查看具体日期/时间与价格）；`24H` 视图在本地停机断档时可选用新浪 5 分钟 K 线补齐。
- [ ] **扩展离线兜底**：本地服务未启动时，`chrome-extension/background.js` 的 `fetchDirectSina()` 可选增加浙商积存金直连兜底。
- [ ] **记一笔增强**：支持“输入总金额自动反算克重”的双向计算（适合银行积存金按金额买入场景）。
- [ ] **目录整理（仅当前开发机）**：当前开发机存在 `d:\google-ant\glod` 与嵌套目录 `d:\google-ant\glod\AurumPulse`，后续可合并为单一 Git 目录以省去手动同步。
- [ ] **正式发布 `v1.5.0`（待用户确认后再执行）**：
  1. 升级 `updater.py` 中的 `APP_VERSION` 与 `chrome-extension/manifest.json` 中的 `version`。
  2. 将 `dev` 合并至 `main`。
  3. 在 GitHub 创建 `v1.5.0` Release（此时其他已安装用户的自动更新功能才会检测到新版本）。

---

## 5. 开发约定与注意事项

- **禁止提交隐私文件**：严禁将 `gold_app.db` 提交到任何分支。
- **发布控制**：未经明确要求，不要直接推送到 `main` 或创建 GitHub Release。
- **修改代码前先确认**：若涉及较大改动或架构调整，先给出方案再动手。
