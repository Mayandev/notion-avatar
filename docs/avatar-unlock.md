# 单张头像解锁

免费 AI 生成成功后，若水印已添加且原图数据 URL 不超过 1,700,000 字符，页面暂存有效一小时的加密购买凭据。源照片不进入订单。点击购买后才写入私有订单，Stripe Checkout 按单次 199 美分收款。无新积分、无订阅，也不重新生成或放大图像。

## 发布和回退

1. 在隔离的 Supabase 测试项目确认基础迁移和 pg_cron 已启用。应用 20261217090000_avatar_unlocks.sql，检查 cron.job 中的 expire-avatar-unlocks 任务。只有服务端可读写订单。
2. 设置测试项目 URL 与密钥、Stripe 测试密钥、对应测试 Webhook 签名密钥、NEXT_PUBLIC_URL 为测试站原点。回调路径为 /api/stripe/webhook，监听 checkout.session.completed 和 checkout.session.async_payment_succeeded。不要将测试站指向正式支付或生产订单库。
3. 在测试站设置 AVATAR_UNLOCK_ENABLED=true 后构建。登录免费账号生成，验证免费下载、取消返回、重新进入同一会话。用 Stripe 测试卡完成一次付款，验证返回页和账户页能下载原始图片，另一账号看不到。重放事件验证 paid_at 不变。验证额度和订阅不变。
4. 正式发布前确认隐私说明、订单留存和退款流程。生产项目应用相同迁移，部署后核验回调和公开页面。在正式环境设置开关并重新部署。变更文案时同步 Cloudflare 静态目录，见 infra/static/README.md。
5. 回退时关闭开关并重新部署，保留订单表、回调与下载接口以服务已付款用户。已打开的支付会话可能继续完成。不要删除订单表或关闭整个 Stripe Webhook。

## 观察指标

GA 按用户观察 avatar_generated、avatar_offer_view（single 为真）、avatar_unlock_click、begin_checkout（item_name 为 avatar）、checkout_error、avatar_unlock_verified、avatar_download。返回页刷新、从账户打开都会重复触发 verified，不用该事件统计成交。下载事件只代表点击。对比上线前后每千位生成用户的全部 AI 收款与成本，同时跟踪订阅及积分包变化。

以下查询只用于近期对账。未付款记录会被清理，不能用表内未付款数算历史转化率。长期成交以 Stripe 的 price_type=avatar 付款会话去重，扣除退款和手续费后单独核算。

```sql
select date_trunc('day',paid_at at time zone 'UTC') as day_utc,
       count(*) as orders, count(distinct user_id) as buyers,
       count(*) * 1.99 as gross_usd
from public.avatar_unlocks
where paid_at >= now() - interval '7 days'
group by 1 order by 1;
```
