# 单张头像解锁

免费 AI 生成成功后，若水印已添加且原图数据 URL 不超过 1,700,000 字符，页面暂存有效一小时的加密购买凭据。源照片不进入订单。点击购买后才写入私有订单，Stripe Checkout 按单次 199 美分收款。无新积分、无订阅，也不重新生成或放大图像。

每个生成版本单独判断权益。可购买时，结果页同时提供单张解锁、免费下载带水印的预览图和购买 10 积分。积分用于之后的生成。已付费的版本可下载原图，也可在浏览器里导出 256、512 像素或原尺寸的 PNG。透明背景只清除与画布边缘相连的浅色区域，未封闭的衣服轮廓也可能变透明。可在棋盘格上预览并取消透明选项。导出不调用模型或消耗积分。

## 发布和回退

1. 在隔离的 Supabase 测试项目确认基础迁移和 pg_cron 已启用。应用 20261217090000_avatar_unlocks.sql，检查 cron.job 中的 expire-avatar-unlocks 任务。只有服务端可读写订单。
2. 设置测试项目 URL 与密钥、Stripe 测试密钥、对应测试 Webhook 签名密钥、NEXT_PUBLIC_URL 为测试站原点。回调路径为 /api/stripe/webhook，监听 checkout.session.completed 和 checkout.session.async_payment_succeeded。不要将测试站指向正式支付或生产订单库。
3. 在测试站设置 AVATAR_UNLOCK_ENABLED=true 后构建。登录免费账号生成，验证免费下载、取消返回、重新进入同一会话。用 Stripe 测试卡完成一次付款，验证返回页和账户页能下载原始图片，另一账号看不到。重放事件验证 paid_at 不变。验证额度和订阅不变。
4. 正式发布前确认隐私说明、订单留存和退款流程。生产项目应用相同迁移，部署后核验回调和公开页面。在正式环境设置开关并重新部署。变更文案时同步 Cloudflare 静态目录，见 infra/static/README.md。
5. 回退时关闭开关并重新部署，保留订单表、回调与下载接口以服务已付款用户。已打开的支付会话可能继续完成。不要删除订单表或关闭整个 Stripe Webhook。

## 观察指标

在 GA4 中按用户建立漏斗。将事件参数 `entry` 注册为事件级自定义维度，用 `home` 区分首页，`photo`、`faces`、`style` 区分三个指南页，`direct` 表示没有上述来源。统计购买时按商品 ID 区分单张、积分、订阅和团队。比较上线前后每千位生成用户的全部 AI 收款与成本，同时跟踪订阅及积分包变化。

| 阶段 | 事件 | 口径 |
| --- | --- | --- |
| 选照片 | photo_entry_view → photo_entry_click → photo_selected | 入口至少一半可见、打开文件选择器、照片通过校验。生成器内重新选图带有 surface=generator |
| 生成 | photo_preview_loaded → avatar_generate_click → avatar_generated | 登录返回可能再次加载预览。按用户去重，区分首次生成与 refinement 微调 |
| 选择商品 | avatar_result_offer_view → avatar_unlock_click 或 avatar_credits_click | single 表示单张可买。旧的 avatar_offer_view 只用于无单张报价时的下载弹框 |
| 结账 | begin_checkout → purchase | 创建结账会话后开始统计，服务器确认付款且匹配本标签页的待支付记录后才记成交 |
| 下载 | avatar_download | 只表示点击。paid、edge、transparent 标记版本权益、尺寸和透明选项 |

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
