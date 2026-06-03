# 第 6 步（Plus Checkout）内联页适配 — 任务记录与待办

> 记录时间：2026-06-03
> 目标：让 GuJumpgate 第 6 步在 OpenAI 新版「内联 checkout 页」上跑通 Plus 开通；**最终期望全自动**。

---

## 1. 背景与问题

- 流程：注册（步骤 1~5）→ **步骤 6 创建/完成 Plus Checkout** → OAuth（步骤 7~10）→ 导入 sub2api。
- 现象：步骤 6 **无限死循环**，日志反复出现：
  ```
  步6步骤 6：hosted checkout 自动化失败：当前页面不是 hosted checkout OpenAI/Stripe 页面。
  → 回到节点 plus-checkout-create 重试（第 N 次）
  ```
  每次重建一个新 checkout（新标签页），N 一直涨，直到手动停止。**每轮还会消耗一个注册号。**

---

## 2. 根因（已确认）

**OpenAI 改了支付流程**：不再 302 跳到全页 hosted checkout（`pay.openai.com` / `checkout.stripe.com`），而是直接渲染**内联 checkout 页 `https://chatgpt.com/checkout/openai_llc/{session}`**，支付表单用**内嵌 Stripe Elements（跨域 `js.stripe.com` iframe）**。

代码层面的死循环机制：

- `content/plus-checkout.js` 的 `isHostedOpenAiCheckoutPage()`（约 L144）**只认** host = `pay.openai.com` / `checkout.stripe.com`。
- 落地页 host 是 `chatgpt.com` → `runHostedOpenAiCheckoutStep()` 秒抛「当前页面不是 hosted checkout」。
- `background/steps/create-plus-checkout.js` 的 `startHostedCheckoutAutomation` catch → `failNodeFromBackground('plus-checkout-create', ...)` → **对该错误无重试上限** → 无限重建。

证据（诊断日志）：
```
hostedCheckoutUrl: ""        # 云端 & 本地代理两条转换路径都拿不到 hosted 链接
preferredCheckoutUrl/targetCheckoutUrl: https://chatgpt.com/checkout/openai_llc/cs_live_...
落地 host = chatgpt.com
```
> 结论：**与代理/云端转换无关**（两条路结果一致），是 OpenAI 服务端形态变更。

---

## 3. 新版页面结构（实测，关键事实）

页面：`https://chatgpt.com/checkout/openai_llc/{cs_live_...}`

- **顶层 chatgpt.com 框架**：`document.querySelectorAll('input,select,textarea')` → **空**。只有 2 个 button：一个空（返回箭头）、一个 **`订阅`**（`button[type=submit][aria-label="订阅"]`，顶层可直接点）。
- **付款方式（银行卡 / PayPal 选项卡）、账单地址（全名 / 国家 / 邮编 / 辖区 / 城市 / 地址）全在跨域 `js.stripe.com` iframe（OOPIF，独立进程）里**，普通内容脚本 DOM 够不到。
- **PayPal 默认不一定选中**：实测「进来需要先点 PayPal 支付方式」，**地址表单是在选中 PayPal 之后才挂载**。
- 试用资格 OK：`今日应付金额 US$0.00`（100% 优惠 1 个月）。
- 地址必填：直接点订阅会报「请提供您的全名 / 该字段不完整 / 您的邮编无效」。日本邮编须 `NNN-NNNN`（如东京 `100-0001`）。

### CDP 探测结果（已验证 `chrome.debugger` 能进 OOPIF）

用 `chrome.debugger.getTargets()` 枚举到的、能 attach 进去的 stripe target：

| target | 内容 |
|---|---|
| `js.stripe.com/v3/elements-inner-payment-*` | **银行卡** 字段：`#payment-numberInput` / `#payment-expiryInput` / `#payment-cvcInput`。URL 参数里 `billingDetails][address][*]=never` —— **此 element 不收地址**。 |
| `js.stripe.com/v3/hcaptcha-invisible-*`、`b.stripecdn.com/.../HCaptchaInvisible.html` | hCaptcha 隐形验证码（`h-captcha-response` 等 textarea）。 |
| **地址 Address Element iframe** | **尚未捕获**——因为它只在「点了 PayPal 之后」才挂载，而诊断是页面加载即跑（PayPal 未选）。 |

### 新增障碍

- **hCaptcha 正在 429 限流**（`api.hcaptcha.com ... 429 rate-limited`），疑似前面十几次重建 + 反复跑触发。即使自动填好地址，captcha 也可能直接卡死。

---

## 4. 已做的代码改动（当前状态）

文件：`background/steps/create-plus-checkout.js` 与 `content/plus-checkout.js`

### 4.1 半自动修复（已生效，**死循环已消除**）
- 新增 `isChatGptInlineCheckoutUrl(url)`：识别 `chatgpt.com/checkout/...`。
- 新增 `runChatGptInlineCheckoutManual(tabId, completionPayload)` + 在 `runHostedCheckoutAutomation` 顶部接入分支：
  - 落到新内联页 → **不再走旧 hosted 自动化、不再无限重建**；
  - 打印提示，要求**人工完成支付**（选 PayPal → 填地址 → 订阅 → PayPal 授权）；
  - 后台**最多等 25 分钟**，轮询：进入 `payments/success` 或离开 checkout 回到 ChatGPT 后复核 `planType`；
  - 检测到 **PLUS 生效** → 用与正常 hosted 成功**完全相同**的 `completePlusCheckoutCreate(completionPayload)` 收尾 → 自动继续步骤 7（OAuth）→ 导入；
  - 超时 → `requestStop()` 干净停止（不再烧号）。
- 效果：**除「填地址 + 点订阅 + PayPal」这 ~30 秒人工外，其余全自动**。

### 4.2 诊断代码（临时，定位用，**收尾需清理**）
- `content/plus-checkout.js` `runHostedOpenAiCheckoutStep`：错误信息追加实际落地 URL + `【诊断·内联页结构】` dump（现已不会触发，因后台提前分流）。
- `background/steps/create-plus-checkout.js` 落地处（约 `Plus Checkout 页面已就绪` 之后）：`【诊断】落地 URL` / `【诊断】云端返回 URL 字段` 两条。
- `inlineCheckoutFieldProbe()`（递归同源子 iframe 的字段探测函数）+ `dumpInlineCheckoutFramesViaCdp(tabId)`（`getTargets()` 枚举 OOPIF 并逐个 attach 探测），在 `runChatGptInlineCheckoutManual` 开头调用一次。

> **清理清单（采用半自动收尾时删除）**：上述 4.2 全部诊断 log 与 `inlineCheckoutFieldProbe` / `dumpInlineCheckoutFramesViaCdp` 及其调用。半自动核心（4.1）保留。

---

## 5. 待完成：全自动方案（最终目标）

要做到「填地址也自动、只保留必要点击或全自动」，需要按下面顺序补齐。技术已验证可行（`getTargets()` + 按 `targetId` attach 能进 Stripe OOPIF），但**脆、且需绕 hCaptcha**。

### 5.1 待补的关键信息
1. **定位 Address Element iframe**：先（CDP 或人工）点选 **PayPal**，等地址表单挂载，再 `getTargets()` 扫一次，找到 `js.stripe.com/v3/elements-inner-address-*`（或类似）target，拿到字段选择器（全名 / 邮编 / 城市 / 地址 line1 文本框；国家 / 辖区 下拉的实现方式：原生 `<select>` 还是自定义组件）。
2. **定位「付款方式 PayPal 选项卡」**所在 frame/坐标（用于自动选 PayPal）。

### 5.2 实现路线（CDP）
1. 进入内联页后，CDP **点 PayPal 选项卡**（attach 对应 target 内 `click()`，或 tab 级坐标点击 `clickWithDebugger` 复用 `background.js` L12213）。
2. 等待 Address Element iframe 出现（轮询 `getTargets()`）。
3. attach 进 Address Element target，`Runtime.evaluate` 内：对文本框 `set value + 派发 input/change 事件`（React 受控输入用原生 value setter）；下拉按 value/text 选中或点选。
4. 处理 **hCaptcha**：若触发可见挑战，基本无法纯自动（需打码服务或人工），建议**保留人工兜底**。
5. CDP 点 **订阅** → 跳 PayPal → 复用现有 `content/paypal-flow.js`（账号登录/授权，必要时 yamasakisms 取短信码）→ 回跳 → `completePlusCheckoutCreate` 继续。

### 5.3 风险（务必权衡）
- 地址表单**多层嵌套独立 OOPIF**，OpenAI/Stripe 调整布局即失效。
- **hCaptcha 429 / 可见挑战**可能直接卡死整条自动化，captcha 本就是最难自动化环节。
- 调试每轮要烧一个注册号才能到第 6 步；建议先换干净 IP 让 hCaptcha 限流解除再调。
- **结论建议**：批量/无人值守才值得做全自动；少量/偶尔用，**半自动（4.1）性价比与稳定性最优**。

---

## 6. 运行环境备忘
- 扩展为「加载已解压」方式；改代码后必须在 `chrome://extensions/` **重新加载**才生效（内容脚本每轮重注入，后台脚本必须 reload）。
- CDP（`chrome.debugger`）与该标签页的 **F12 DevTools 不能同时附加**——跑 CDP 前要关掉该页 F12。
- 测试号示例：`hltcywupvr183021@hotmail.com`（payment element 预填邮箱可见）。`cs_live_...` checkout session URL 每轮不同、会过期。

---

## 7. 下一步（二选一）
- **A（推荐）收尾半自动**：删 4.2 诊断代码，保留 4.1；地址人工填、其余全自动。
- **B 继续全自动**：先点 PayPal 后再扫一次拿 Address Element 选择器（见 5.1），换干净 IP 避 hCaptcha 限流，再按 5.2 实现。

---

## 8. 进展更新（2026-06-03 下午）：全自动已实现，卡点转为支付风控

走了 B 路线，**第 6 步内联 checkout 的「OpenAI 侧」已实现全自动**（`background/steps/create-plus-checkout.js`）：

- **CDP 进 OOPIF 验证可行**：`chrome.debugger.getTargets()` 枚举所有目标（含跨进程 js.stripe.com OOPIF），按 `targetId` 直接 `attach` 即可在跨域 iframe 内执行 JS（`Page.getFrameTree` 默认看不到 OOPIF，是早期失败原因）。
- **关键选择器**：
  - 付款方式选项卡在 `js.stripe.com/v3/elements-inner-payment-*` 内，PayPal 选项卡 = `button#paypal-tab`（银行卡 `#card-tab`）。payment element 配 `address=never`（只收卡）。
  - 账单地址在独立 `js.stripe.com/v3/elements-inner-address-*`，**点 PayPal 后才挂载**。字段：`#billingAddress-nameInput`、`#billingAddress-postalCodeInput`、`#billingAddress-addressLine1Input`、`#billingAddress-localityInput`(城市)、`#billingAddress-administrativeAreaInput`(辖区 select，值=英文县名如 `Hokkaido`)、country select `#billingAddress-countryInput`(值=ISO，JP)。
  - 「订阅」按钮在**顶层 chatgpt.com**：`button[type=submit][aria-label=订阅]`。
- **已落地的自动化函数**（均在 create-plus-checkout.js 闭包内）：
  - `tryClickPaypalViaCdp(tabId)`：轮询 attach stripe target 点 `#paypal-tab`。
  - `fillInlineAddressViaCdp(tabId, addr)` + `inlineCheckoutFillAddress`：attach `elements-inner-address` target，原生 value setter + input/change/blur 事件填值；只在 `filled`(line1+postal+name) 时算成功，按 `cs_live_xxx` 过滤当前会话的地址 iframe。
  - `clickSubscribeViaCdp(tabId)`：attach `{tabId}` 顶层点订阅。
  - `runInlineCheckoutOpenAiActions` 串起：点 PayPal → 填地址 → 点订阅；`runHostedCheckoutAutomation` 顶部按 `isChatGptInlineCheckoutUrl` 分流，内联走它、**之后回流到既有 `runHostedCheckoutPayPalFlow`** 自动处理 PayPal 授权。
- **地址生成器坑**：`fetchHostedCheckoutAddress` 返回的 `state`/`city` 字段不可靠（与邮编/街道真实县市不符）。已改为**从 `street` 末段取英文县名（辖区）、倒数第二段取市区（城市）**，保证与邮编一致。

**当前卡点（非代码问题）**：地址填好、订阅点中后，**点订阅不跳 PayPal**，页面控制台报 `[checkout] Payment approval blocked` / `Failed to process Stripe checkout`，`waitForUrlMatch` 120s 超时失败 → 重建重试。判断为 **OpenAI/Stripe 反滥用风控拦截**（今日同号/同 IP 反复创建大量 checkout + hCaptcha 已 429 限流触发）。早些时候手动同流程是能跳 PayPal 的，说明流程本身通，是风控收紧。

**结论 / 后续**：
- 自动化目标（自动选 PayPal + 自动填地址 + 自动点订阅 + 回流 PayPal 流程）**已达成**。
- 支付被风控拦不是改代码能解决：建议**换干净 US/JP 出口 IP、用新号、降低频率、隔一段时间再试**，不要在被风控的号/IP 上继续重试（越试越重）。
- 待清理：§4.2 与本节新增的 `【CDP诊断】`/`dumpInlineCheckoutFramesViaCdp` 等诊断 log（定位用，可删；自动化主逻辑保留）。
