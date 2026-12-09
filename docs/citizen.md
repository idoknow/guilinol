# Guilin Pass（原市民卡）接入

> 状态：现行
> 负责范围：Guilin Pass（原市民卡）公开查询、角色头像上传与读取接口，以及物品栏查看卡面和扫码页的接入
> 代码入口：`lib/citizen.ts`、`web/src/citizen/`、`web/src/onboarding/pass-card.ts`、`web/src/ui/hotbar.ts`、`web/id/index.html`
> 最后核对：2026-12-09

- `GET /api/citizen/:uid` 无需登录。返回 `{uid, nickname, gender, registeredAt, photoUrl}`；`gender` 是角色的 `m` / `f`，未创建时为 `null`，`registeredAt` 为 Unix 秒。未上传时 `photoUrl` 为 `null`，未找到已验证账号时返回 404。
- `POST /api/citizen/photo` 需要同源、有效登录会话，直接发送原始 `image/webp`（静态角色图，最多 65,536 字节），不带目标账号参数。返回 `{photoUrl}`。每账号每分钟最多 6 次，第 7 次返回 429。
- `GET /api/citizen/:uid/photo` 返回 WebP 本体；应使用卡片返回的 `photoUrl` 而不是自行拼接对象存储地址。
- 不再提供独立背包页；随身物品与 Guilin Pass 角色卡统一收纳在游戏内底部滚轮物品栏（`web/src/ui/hotbar.ts`，第 4 格「角色卡」）；新角色领卡前点开角色卡会提示先到两江机场到达厅「旅客服务」柜台领取，领卡流程见 [onboarding.md](onboarding.md)。`/id/?uid=100000` 是公开扫码分享页，复用与游戏内一致的 3D 翻面卡面（背面带二维码），二维码只编码同源的绝对查看 URL，不依赖世界加载。
- 卡面头像由 `web/src/citizen/portrait.ts` 生成：`renderPortrait(avatar)` 用捏人舞台拍 192×192 WebP 半身像，`uploadPortrait(blob)` 调上面的上传接口。角色卡视图里的「更新卡面头像」和柜台领卡（没有卡面照片时，见 [onboarding.md](onboarding.md)）都用它。
- 发布 API **前**先应用 D1 `migrations/0015_citizen_photo.sql` 或自托管 PG `deploy/postgres/012-citizen-photo.sql`；沿用已有对象存储绑定，头像对象使用独立的 `citizen/` 前缀。无需补传已有用户头像。
