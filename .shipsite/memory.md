# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
_(none yet)_

## Never do
_(none yet)_

## Product decisions
- 2026-12-29 · 收费与实现口径：本地 Kokoro-82M 浏览器合成 + 一次性积分包 $9.90/1,000 与 $19.90/2,500，积分永不过期、可叠加，绝不写 180 天或订阅；整本 MP3/ZIP/M4B 导出必须由服务端验权，免费层只放前两章试听与清洗预览。 — why: 站长拍板「保留收费，换实现方式」及冻结事实表；P26/P27/P38 要求付费导出真拦截且免费价值真实可用。 (from run_d89f5738-7de-design)

## Open issues
- 2026-12-31 · Resolved: preview and production /api/pay/status both report keysBound=true (test on preview, live on production) with correct Waffo products; checkout URLs normalized to checkout.waffo.ai. The previously open payment-re — why: check_site_setup on this run showed keysBound=true in both environments; the earlier open issue blocked 2 QA rounds. (from run_8a306d55-fd4)
- 2026-12-30 · QA keeps finding: commerce:site-payment-redirect: Preview /api/pay/status reports keysBound=false. Trace worker.mjs and imports to /api/pay/checkout and /api/pay/status. Both must use Waffo with PAYMENT_TEST_MERCHANT_ID  — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_5f46d90c-e1c-infra-qa)

## Lessons
- 2026-12-30 · Waffo migrated test-mode checkout URLs on 2026-12-30: API returns checkout-sandbox.waffo.ai links which QA's payment-redirect check rejects; normalize hosted checkout URLs to https://checkout.waffo.ai preserving path and — why: B1 blocked two QA rounds; QA checks redirect host equals checkout.waffo.ai, and verified checkout.waffo.ai serves the test session correctly. (from run_3ad460a4-798)
- 2026-12-29 · 首页工具 DOM 顺序与类名会直接影响自动测量：不要把含多个按钮的行命名为 drop-actions（会被当成拖放控件）；操作条要紧贴拖放区上方，结果紧随操作条，Re-apply cleaning 放在前部紧凑工具栏，播放主控做 sticky 吸底条；disabled 标签不要靠给父容器设 opacity 变淡，而要直接写按钮底色与文字色。 — why: 本阶段唯一一次 render_draft 实测发现 Re-apply cleaning 与播放主控落到首屏外、drop-actions div 被当控件、禁用标签对比 2.6:1 而返修进契约。 (from run_d89f5738-7de-design)
