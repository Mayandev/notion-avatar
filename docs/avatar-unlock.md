# 单张头像解锁

免费 AI 生成成功后，若水印已添加且原图数据 URL 不超过 1,700,000 字符，页面暂存有效一小时的加密购买凭据。源照片不进入订单。点击购买后才写入私有订单，Stripe Checkout 按单次 199 美分收款。无新积分、无订阅，也不重新生成或放大图像。

每个生成版本单独判断权益。可购买时，结果页同时提供单张解锁、免费下载带水印的预览图和购买 10 积分。积分用于之后的生成。已付费的版本可下载原图，也可在浏览器里导出 256、512 像素或原尺寸的 PNG。透明背景只清除与画布边缘相连的浅色区域，未封闭的衣服轮廓也可能变透明。可在棋盘格上预览并取消透明选项。导出不调用模型或消耗积分。

## 免费双图

新版个人生成页通过 `X-Avatar-Choices: 2` 请求双图。仅当服务端预留的是免费额度时才并行绘制两次，合计占一次额度。每次绘制独立执行备用模型策略，费用可能接近单图的两倍。两次调用共享从请求开始计算的 45 秒模型时间预算，超时不保证供应商停止计费。订阅、积分、团队和未带该请求头的旧版页面继续按原规则生成。

任一张失败时返回成功的那张，全部失败时只退一次额度。结果相同、双图响应预计超过 4 MB、启用解锁但双凭据不齐全时保留一张。用户切换版本不会调用模型。进入结账只保存选中的图，取消付款回到该图的水印预览。另一张只在本页可用，结账前可下载水印版。

旧订单和版本 A 以用量记录 ID 为订单 ID。版本 B 使用独立订单 ID，加密凭据内的 `secondOf` 绑定同一用量。数据库通过 `usage_id` 维护外键，`second_of` 唯一约束避免重复创建备选订单。两张图的 Stripe 结账会话、支付状态和下载权限独立。

## 发布和回退

1. 在隔离的 Supabase 测试项目确认基础迁移和 pg_cron 已启用。依次应用尚未执行的 `20261217090000_avatar_unlocks.sql` 和 `20261230090000_avatar_choices.sql`，检查 cron.job 中的 expire-avatar-unlocks 任务。只有服务端可读写订单。启用单张解锁时，若 PostgREST 暂时读不到新字段，生成接口降为单图。
2. 设置测试项目 URL 与密钥、Stripe 测试密钥、对应测试 Webhook 签名密钥、NEXT_PUBLIC_URL 为测试站原点。回调路径为 /api/stripe/webhook，监听 checkout.session.completed 和 checkout.session.async_payment_succeeded。不要将测试站指向正式支付或生产订单库。
3. 在测试站设置 AVATAR_UNLOCK_ENABLED=true 后构建。登录免费账号生成，验证免费下载、取消返回、重新进入同一会话。用 Stripe 测试卡完成一次付款，验证返回页和账户页能下载原始图片，另一账号看不到。重放事件验证 paid_at 不变。验证额度和订阅不变。
4. 正式发布前确认隐私说明、订单留存和退款流程。生产项目应用相同迁移，部署后核验回调和公开页面。在正式环境设置开关并重新部署。变更文案时同步 Cloudflare 静态目录，见 infra/static/README.md。
5. 仅需暂停双图时设置 `AVATAR_DUAL_PREVIEW=false` 并重新部署。需要暂停全部新单张购买时关闭 `AVATAR_UNLOCK_ENABLED` 并重新部署，保留订单表、回调与下载接口以服务已付款用户。已打开的支付会话可能继续完成。不要删除订单表或关闭整个 Stripe Webhook。

## 核对实际出图模型

用已登录的测试账号在个人生成页分别提交一张公开样照和一段文字。开发者工具的网络面板中，检查两次 `POST /api/ai/generate-avatar` 的响应。仅记录成功响应的 `generation` 和可选的 `alternative.generation` 字段，完整响应含图片和可能用于购买的凭据，不要复制到分析工具。

- `mode` 应依次为 `photo2avatar` 和 `text2avatar`。两者通常都返回 `model = gemini-3.1-flash-lite-image` 和 `fallback = false`。
- 主模型不可用且备用模型成功时，返回 `model = gemini-2.5-flash-image` 和 `fallback = true`。强制使用 2.5 时回退标记为 false。
- `elapsedMs` 从首次请求模型到 PNG 处理完成，包含回退时间，不含登录、加水印、存储和网络回传。可对照同次请求的 `avatar_model_success` 日志。
- 本地模拟图片不含模型信息。登录失败、额度不足或请求失败都不能算作出图成功。

## 观察指标

在 GA4 中按用户建立漏斗。将事件参数 `entry` 注册为事件级自定义维度，用 `home` 区分首页，`photo`、`faces`、`style`、`profile` 区分四个指南页，`direct` 表示没有上述来源。统计购买时按商品 ID 区分单张、积分、订阅和团队。比较上线前后每千位生成用户的全部 AI 收款与成本，同时跟踪订阅及积分包变化。

| 阶段 | 事件 | 口径 |
| --- | --- | --- |
| 选照片 | photo_entry_view → photo_entry_click → photo_selected | 入口至少一半可见、打开文件选择器、照片通过校验。生成器内重新选图带有 surface=generator |
| 登录 | avatar_login_required → photo_preview_loaded 或 text_draft_loaded | 草稿加载也可能来自刷新或首页跳转，不能把它单独算作登录成功 |
| 生成 | avatar_generate_click → avatar_generated | 按用户去重，区分照片和文字。登录前后可能各点击一次 |
| 选图和对比 | avatar_choice_select、avatar_compare | 主动切换版本、打开原照对比。默认选中 A 不算主动选择 |
| 满意度 | avatar_feedback → avatar_feedback_reason | 每次查看结果时，每张图可评一次 up 或 down。负面原因可选 likeness、style、details 或 other |
| 团队案例 | team_case_view | view 为 photos 或 avatars，统计主动切换 |
| 选择商品 | avatar_result_offer_view → avatar_unlock_click 或 avatar_credits_click | single 表示单张可买。旧的 avatar_offer_view 只用于无单张报价时的下载弹框 |
| 结账 | begin_checkout → purchase | 创建结账会话后开始统计，服务器确认付款且匹配本标签页的待支付记录后才记成交 |
| 下载 | avatar_download | 只表示点击。paid、edge、transparent 标记版本权益、尺寸和透明选项 |

每次生成只记一次 `avatar_generated`，`choice_count` 记录实际返回张数。主图的 `generation_ms` 反映模型处理时间，`preview_wait_ms` 包含请求、等待两张图和读取响应的时间。报价按本页实际看到的版本分别记一次。反馈只通过 GA4 发送，未写入订单或用量表，不附带照片、生成图或描述。分别统计评价覆盖率和已评价中的好评率。主动评价有选择偏差，不能直接推断全部用户的满意度。

在 GA4 中将 `choice_count`、`avatar_variant`、`rating`、`reason`、`mode`、`avatar_model`、`model_fallback` 注册为事件级自定义维度，将 `generation_ms`、`preview_wait_ms` 注册为毫秒指标。只有生成成功才记录耗时。从结果页进入的下载、报价、结账和验证后的支付沿用对应图片的模型信息。直接从定价页结账、没有匹配的同标签页订单或使用旧版页面时，模型可能为空，单独列为未知。

按相同时间段、同一生成方式比较看到单张报价的用户中点击解锁和实际购买的比例。分母只计 `single` 为真的报价曝光，成交仅计商品 `avatar`。备用模型只在服务异常时启用，等待时间和请求分布均可能不同，不能用这两组的转化差异判断哪个模型画得更好。

`purchase` 使用单独生成的随机交易标识去重。刷新返回页、从账户打开会再次触发 `avatar_unlock_verified`，不据此统计成交。用户关闭标签页、禁止存储、未回跳、在同一标签页开启另一笔结账或支付稍后才到账时，浏览器可能漏记成交。积分与订阅仍由 Stripe 签名 Webhook 发放，收据查询只用于确认支付状态。

以下查询只用于近期对账。未付款记录会被清理，不能用表内未付款数算历史转化率。长期成交以 Stripe 的 price_type=avatar 付款会话去重，扣除退款和手续费后单独核算。

```sql
select date_trunc('day',paid_at at time zone 'UTC') as day_utc,
       count(*) as orders, count(distinct user_id) as buyers,
       count(*) * 1.99 as gross_usd
from public.avatar_unlocks
where paid_at >= now() - interval '7 days'
group by 1 order by 1;
```
