# 团队活动照片直播系统设计

- 日期：2026-08-12
- 状态：已由 `2026-08-14-team-photo-album-mvp-design.md` 取代第一版实施范围，保留作未来增强参考
- 适用范围：单团队、多活动、公开观看、内部扫码上传

## 1. 目标

为团队搭建一套自有的活动照片直播系统。工作人员使用独立二维码在手机或电脑端批量上传照片，照片直接进入阿里云 OSS，经校验和派生图处理后自动出现在公开照片墙。公众无需登录即可浏览；活动默认开启全屏播放、分享和高清 JPEG 下载，管理员可以逐活动关闭这些能力。

系统需要支持大型活动、多名工作人员同时上传、单场上万张照片，以及相机 JPEG、手机 HEIC 和常见 RAW 原片。后台由团队自己的多个管理员维护，不包含客户租户、套餐或收费能力。

## 2. 已确认的产品原则

1. 公开观看与内部上传使用不同链接和不同二维码。
2. 公开相册无需登录，任何获得观看链接的人均可访问。
3. 内部上传无需账号；上传二维码在 URL Fragment 中携带可撤销、可轮换、可过期的高熵 bootstrap code，用于换取匿名上传会话。
4. 合法文件处理成功后自动发布，管理员可随时隐藏、恢复或移入回收站。
5. 每个活动共用同一套模板引擎，但封面、Logo、品牌色、水印和功能开关均独立保存。
6. 第一版采用 C「景深镜头」交互：选中照片向镜头推进，邻近照片后退、变暗并轻微虚化。
7. 原片始终私有；活动开启公开下载时，公众下载高质量 JPEG 派生图，管理员可以下载原片。
8. OSS 参数可由负责人在后台配置，永久凭据不得进入浏览器。

## 3. 第一版范围

### 3.1 包含

- 多管理员登录与负责人、普通管理员两级权限。
- 活动创建、编辑、复制样式、上线、结束和归档。
- 活动封面、移动端封面、焦点、遮罩、标题位置、Logo、品牌色和水印配置。
- 独立的观看二维码与上传二维码。
- 上传令牌轮换、撤销、有效期和上传时间窗口。
- 图片/RAW 批量上传、分片上传、断点续传、逐文件进度和失败重试。
- 自动校验、方向纠正、色彩转换、公开派生图生成和自动发布。
- 公开照片墙、最新排序、文件名或照片编号搜索、全屏浏览、自动播放、分享和高清下载；活动开关同时控制 UI 与 API。
- 自动齐边照片墙，无固定跨格造成的大面积空槽。
- C「景深镜头」交互及低性能/减少动态效果降级。
- 照片批量隐藏、恢复、移入回收站、原片下载和处理失败查看。
- OSS 存储配置、连接测试、配置版本和安全凭据保存。
- 管理操作日志、照片处理失败筛选和运维健康端点。

### 3.2 不包含

- 多客户租户、订阅、套餐、支付或商业计费。
- 人脸识别、AI 修图或智能选片。
- 公众上传。
- 公众账号、评论和社交关系。
- 匿名点赞及“热门”排序；原型中的“热门”入口不进入第一版。
- 在线 RAW 精细调色；第一版只生成可靠的标准化预览/展示图。

## 4. 用户和权限

本系统是单团队协作工具，不做活动归属隔离。所有普通管理员都能管理团队的全部活动；负责人额外掌握系统级配置和不可逆操作。

| 操作 | 负责人 | 普通管理员 | 上传人员 | 公开访客 |
| --- | --- | --- | --- | --- |
| 查看和管理所有活动 | 是 | 是 | 否 | 否 |
| 创建、编辑、上线、结束活动 | 是 | 是 | 否 | 否 |
| 生成/轮换二维码、管理照片、下载原片 | 是 | 是 | 否 | 否 |
| 查看活动相关操作日志 | 是 | 是 | 否 | 否 |
| 管理管理员、默认模板和 OSS 配置 | 是 | 否 | 否 | 否 |
| 恢复归档活动、永久删除照片 | 是 | 否 | 否 | 否 |
| 上传并查看当前匿名上传会话的批次结果 | 否 | 否 | 是 | 否 |
| 查看已发布照片 | 是 | 是 | 否 | 是 |
| 搜索、播放、分享、下载公开 JPEG | 是 | 是 | 否 | 活动对应开关开启时 |

管理员使用独立用户名和密码登录。密码使用 Argon2id 哈希；会话存放于 `HttpOnly`、`Secure`、`SameSite=Lax` Cookie。初始负责人通过部署时的一次性初始化流程创建，普通管理员由负责人创建或重置密码。普通管理员不能提升自己的角色、查看 OSS Secret、永久删除对象或恢复归档活动。

上传人员没有账号。高熵二维码代码先换取设备范围的匿名 `upload_session` Cookie；每个上传批次、票据和处理结果均绑定该会话。上传页刷新后只能恢复这个会话创建的批次，不能枚举同一二维码下其他设备的上传记录。

## 5. 信息架构

### 5.1 公开端

- `/a/{eventSlug}`：活动照片墙。
- `/a/{eventSlug}/photo/{photoId}`：可分享的单张照片地址；页面仍以全屏查看器呈现。
- 首屏包含活动封面、活动名称、日期地点、直播状态、浏览量、照片数和主要操作。
- 主操作包含最新照片，以及由活动开关控制的搜索、自动播放、分享二维码和高清下载。关闭后对应按钮不渲染；搜索参数和下载 API 返回 `404`，避免仅隐藏前端按钮。
- 照片列表采用游标分页和可视区域懒加载；实时新增照片插入顶部，不整体刷新页面。
- 单张深链只在照片为 `published` 且活动可公开访问时返回；照片隐藏、回收或删除后深链返回 `404`，并且不能获得相邻照片或新签名地址。

### 5.2 上传端

- `/u/{eventSlug}#code={opaqueBootstrapCode}`：内部上传入口。URL Fragment 不会随 HTTP 请求、Referer 或代理日志发送；页面用代码交换匿名上传会话后立即通过 `history.replaceState` 清除 Fragment。
- 页面显示活动名称、令牌状态、上传时间窗口、格式/大小限制、文件队列、进度、重试和发布结果。
- 二维码只包含应用地址和不透明令牌，不包含 OSS AccessKey、STS 凭据或对象路径规则。
- 换取会话前不加载第三方脚本或像素；上传页面返回 `Referrer-Policy: no-referrer` 和 `Cache-Control: no-store`。
- 上传令牌无效、过期、被撤销或活动已停止接收时，页面禁止选片并显示明确原因。换取成功后，浏览器只持有 `HttpOnly`、`Secure`、`SameSite=Lax` 的会话 Cookie。

### 5.3 管理后台

- 活动管理：活动状态、内容与样式、观看二维码、上传二维码、上传限制。
- 照片管理：处理状态、搜索、批量隐藏/恢复/回收、原片下载和失败原因。
- OSS 设置：存储位置、访问域名、凭据模式、连接测试和配置版本。
- 管理员设置：账号、角色和密码重置。
- 操作日志：谁在何时对哪个活动、照片或系统配置执行了什么操作。

### 5.4 活动生命周期

| 状态 | 公开页面 | 新上传 | 在途上传 | 实时流 | 后台行为 |
| --- | --- | --- | --- | --- | --- |
| `draft` | `404` | 禁止 | 无 | 关闭 | 可完整编辑并预览 |
| `live` | 可访问 | 上传开关和时间窗口允许时开放 | 按票据规则完成 | 开启 | 可编辑内容、样式和照片 |
| `ended` | 可访问，显示“活动已结束” | 禁止新批次 | 正常结束操作允许宽限完成 | 开启；在途处理仍可发布并发送全部变更 | 可编辑、可重新切回 `live` |
| `archived` | 可访问，静态归档 | 禁止 | 归档前必须已全部结束 | 关闭 | 内容和照片只读，从默认活动列表隐藏；仅负责人可恢复到 `ended` 后再修改 |

合法转换为 `draft → live → ended → archived`、`ended → live`、`archived → ended`（仅负责人）。执行 `ended → archived` 前必须不存在非终态 upload ticket、`processing` photo 或运行/等待中的 media job；否则归档按钮禁用并列出待完成数量，管理员可以等待或先执行明确的紧急取消/失败处置。`live` 另有 `accept_uploads` 和起止时间控制上传，不需要结束公开直播才能暂停收片。

“轮换二维码”只禁止旧代码创建新会话，并把旧代码创建的现有会话转为 `draining`：不能创建新批次/票据，但已签发票据按宽限规则继续。“紧急取消上传”是单独的管理员动作，会撤销会话、终止所有未完成票据并由服务端清理 multipart；该动作需要二次确认并写入审计日志。

## 6. 活动模板与封面

第一版只提供一套成熟的 `depth-gallery-v1` 模板。模板定义页面结构、照片墙布局和 C「景深镜头」交互，不把品牌内容写死。

每个活动独立保存：

- 桌面封面对象和可选的移动端封面对象。
- 封面焦点 `(x, y)`、高度、遮罩透明度和标题对齐方式。
- 活动名称、描述、日期、地点、Logo、主题色和水印。
- 搜索、自动播放、分享、公开下载四个明确的布尔开关，第一版默认全部开启。
- 播放间隔（默认 5 秒，可选 2/5/10/15 秒）和转场强度（标准/弱化）。

创建活动时可选择默认模板或复制另一活动的样式。复制样式会深拷贝封面、Logo 和水印等品牌资产到新活动自己的不可变资产 Key，并复制视觉/功能配置；不复制照片、访问统计、令牌或二维码。后续修改系统默认模板不会自动改变已上线活动；活动保留创建时的模板版本和配置快照。

封面可以从本地上传或从活动照片中选择。无论来源如何，保存时都会生成独立的 `event_asset`，不继续引用原照片；因此原照片隐藏、回收或删除不会破坏封面。后台提供桌面/手机实时预览和焦点拖动，避免主体在响应式裁切时被截断。替换品牌资产后，旧版本保留 30 天供回滚，再由生命周期任务清理。

## 7. 照片墙与交互设计

### 7.1 无空槽布局

照片墙使用基于原图宽高比的 justified rows（自动齐边行）算法：

1. 根据容器宽度、目标行高和图片宽高比计算每行分组；桌面目标行高 220 px、间距 10 px，窄于 768 px 时目标行高 140 px、间距 6 px。
2. 对整行图片按比例缩放，使左右边缘同时对齐。
3. 图片之间只保留统一间距，不使用固定 `row-span`/`column-span`。
4. 非最后一行的内部空槽不得超过“设定间距 + 1 px”。最后一行左对齐且不强行拉伸；直播中先保留未成行图片，直到达到目标行高的 70% 再显示，活动结束后允许最后一行出现右侧余量。
5. 窗口宽度变化时重新计算可见行，保持原始顺序。

单场上万张照片时只渲染视口附近的行。布局元数据由服务端返回宽高，浏览器无需等待原图下载后再排版，从而减少跳动。

### 7.2 C「景深镜头」交互

- 桌面端悬停在 160 ms 内产生最大 2° 透视、`scale(1.015)` 和阴影反馈；触摸设备不使用悬停态。
- 点击后，选中照片在 360 ms 内使用 `transform` 过渡至查看器；当前视口内其余已渲染照片缩放到 `0.94`、亮度降至 `55%`、模糊 2 px。动画使用统一的弹簧感贝塞尔曲线，不改变文档布局。
- 查看器始终支持键盘前后、触摸滑动、关闭和信息；活动开关开启时额外支持高清下载和自动播放。
- 关闭时按原路径回落到照片墙位置，产生连贯的物理反馈。
- 动画优先使用 `transform` 和 `opacity`，避免大范围布局重排。
- 不对数千个节点同时应用模糊；只影响虚拟列表当前已渲染的节点，最多 40 张。
- `prefers-reduced-motion: reduce` 时取消透视、缩放、模糊和位移动画，只使用 120 ms 淡入淡出。第一版不依赖浏览器无法稳定读取的“节能模式”判断。
- 公开下载或自动播放开关关闭时，查看器移除对应控件并拒绝对应 API；浏览、前后切换和关闭始终可用。

## 8. 技术架构

采用 TypeScript 全栈单体和独立媒体工作进程：

```mermaid
flowchart LR
    V["公开访客"] --> N["Nginx / HTTPS"]
    U["团队上传人员"] --> N
    A["管理员"] --> N
    N --> W["Next.js Web / API"]
    W --> P[("PostgreSQL")]
    W --> Q["数据库持久化任务队列"]
    Q --> M["媒体编排 Worker"]
    M --> S["无网络解码沙箱"]
    U -->|"短期 STS，直传/分片"| I[("OSS incoming 私有 Bucket")]
    W -->|"签发上传票据"| U
    I --> M
    M --> O[("OSS publish 私有 Bucket")]
    W -->|"短期 OSS GET URL"| V
    O --> V
```

组件职责：

- **Next.js Web/API**：公开页面、上传页、管理后台、鉴权、活动/照片 API、上传票据、OSS 回调和实时事件。
- **PostgreSQL**：业务元数据、权限、令牌哈希、上传票据、照片状态、配置版本、任务和审计日志。
- **媒体编排 Worker**：从 OSS 读取冻结原片、管理任务租约、启动解码沙箱、校验输出并上传派生图。它不在自身进程中解析不可信图片。
- **无网络解码沙箱**：每任务独立的非 root 进程/容器，只能读取单个任务输入目录并写入空输出目录；根文件系统只读，没有网络和 OSS/数据库凭据，限制 CPU、内存、临时磁盘、文件描述符和墙钟时间。沙箱内固定版本的 libvips/libheif/LibRaw 执行真实解码。
- **OSS incoming Bucket**：只接收私有原片，禁止公共读写和目录列表。
- **OSS publish Bucket**：只保存处理成功的派生图；保持私有。第一版统一通过应用 API 在确认照片仍为 `published` 后签发短期 OSS GET URL，不混用 CDN 鉴权。后续接入 CDN 时另行设计缓存撤销语义。
- **Nginx**：TLS、反向代理、上传 API 限流和 SSE 长连接配置。

Web、Worker 与沙箱构建定义使用同一代码仓库，但作为不同进程/容器运行。任务队列持久化在 PostgreSQL，第一版不额外依赖 Redis。生产服务器必须支持 Linux namespace/seccomp 或等效容器隔离；若运行环境无法提供隔离，不得开启公开二维码上传 RAW/HEIC。

## 9. OSS 后台配置

### 9.1 可配置字段

- 配置名称与是否为新活动默认配置。
- Region、内外网 Endpoint。
- incoming Bucket、publish Bucket。
- 可选的 OSS CNAME 图片域名；第一版不配置 CDN 鉴权。
- 凭据模式：优先使用 ECS RAM 实例角色；兼容 RAM 用户 AccessKey。
- STS 上传角色 ARN、会话时长和 CORS 预期 Origin。阿里云 `AssumeRole` API 最小允许 15 分钟；本系统也固定使用 15 分钟，并在到期前 3 分钟刷新。
- 系统单文件硬上限和新活动默认值：初始均为 500 MB（500,000,000 bytes）；负责人可在 10 MB（10,000,000 bytes）–5 GB（5,000,000,000 bytes）范围内调整。活动可设置不高于系统硬上限的限制，单个上传令牌只能进一步收紧。有效上限取三者最小值。此处业务 MB/GB 均为十进制单位。

### 9.2 凭据安全

- AccessKey Secret 仅通过 HTTPS 提交给应用服务器。
- 服务端使用部署环境中的独立主密钥进行 AES-256-GCM 加密后再写入数据库。
- 每条凭据使用随机 96-bit nonce，以配置 ID 和版本作为 AAD，并保存 `key_id`；禁止 nonce 重用。
- Secret 保存后永不回显，后台只显示掩码；更换时必须重新输入。
- 主密钥不进入数据库或管理页面，凭据不写入日志、错误跟踪或前端状态。
- 主密钥轮换采用“双钥读取、新钥写入、后台重加密、停用旧钥”的流程；备份恢复必须同时验证当前和上一把主密钥可用。若服务器已使用实例角色，则数据库不保存长期 OSS Secret。
- 只有负责人能查看或修改 OSS 配置，所有修改进入审计日志。

### 9.3 测试与版本

“测试连接”会验证 Bucket 存在、Region 匹配、incoming/publish 版本控制已开启、incoming 已配置 1 天后中止未完成 multipart 的生命周期规则、写入/读取/删除测试对象、STS 角色可用、CORS 规则匹配和可选 OSS CNAME 可读。新配置必须测试通过后才能设为默认。

配置采用版本化存储。Bucket、Region 或访问域名变化时创建新版本，已存在活动继续引用原版本，防止历史照片地址失效；凭据轮换可以在同一位置版本上安全更新。被活动引用的配置不能直接删除。

### 9.4 身份与最小权限

| 身份 | 最小权限 |
| --- | --- |
| 浏览器 STS | 仅指定 incoming Bucket 的单个精确对象 Key：`oss:PutObject`、`oss:ListParts`、`oss:AbortMultipartUpload`；不允许 `ListMultipartUploads`、Get、Delete 或写入其他 Key |
| Web/API | `sts:AssumeRole`；incoming 精确 Key/version 的 Head/Get 与复制到 quarantine 前缀；publish 精确 Key 的签名 Get；无批量 List/Delete |
| 媒体编排 Worker | 读取 quarantine 前缀的冻结对象、写入 attempt 专属 publish Key；无浏览器令牌管理或删除权限 |
| 生命周期清理器 | 长期身份只可 AssumeRole；每个 tombstone 或素材清理批次换取 15 分钟会话，session policy 把 `oss:ListObjectVersions` 限制到单个票据随机目录，把 `oss:DeleteObjectVersion` 和 `oss:AbortMultipartUpload` 限制到数据库记录的精确对象 Key；应用层只允许提交该批次持久化的 versionId/uploadId；不得用无 versionId 的 Delete 代替，也不得列举活动目录或 Bucket |
| 公开访客 | 没有 RAM 身份；只能使用应用签发的短期 GET URL |

不同职责使用不同 RAM 角色或凭据，禁止 Web、Worker 和清理器共用全权限 AccessKey。RAM 角色策略与 STS session policy 取交集；后者每次收窄到单一票据的精确 Key。

## 10. 上传和发布数据流

因需要支持默认 500 MB、可配置至 5 GB 的相机原片，浏览器使用 OSS Browser SDK 配合短期 STS，而不是把文件中转到业务服务器。阿里云 STS `AssumeRole` 的最短会话是 15 分钟，因此本设计不使用不可实现的 1–5 分钟 STS。

1. 上传者打开 Fragment 中含 bootstrap code 的上传页。前端把 code POST 给服务端，换取空闲有效期 12 小时的匿名 `upload_session` Cookie，然后清除地址栏 Fragment。每次创建 ticket 时，服务端把会话/Cookie 到期时间原子延长至至少该 ticket 的 `accept_until + 10 分钟`，保证会话覆盖其全部在途票据。上传窗口关闭或二维码轮换后，会话转为 `draining`，只能继续它已拥有的 ticket；紧急取消后转为 `revoked`。
2. 浏览器创建 `upload_batch`，读取每个文件的名称、声明类型、大小和本地指纹，请求 `POST /api/upload-batches/{batchId}/tickets`。
3. 服务端验证活动、会话、有效上限、文件数量、总字节数和频率限制，为每个文件生成不可预测的原始对象 Key 和 `accept_until`。票据所有权绑定匿名会话，不能由其他会话读取或刷新。
4. 服务端调用 `AssumeRole` 签发 15 分钟有效、仅允许指定 incoming Bucket 和该精确对象 Key 的 STS 临时凭据。浏览器会收到临时 AccessKey ID、临时 AccessKey Secret 和 SecurityToken；这三者均会过期，不是后台配置的永久 AccessKey。
5. 小于 20 MB（20,000,000 bytes）的文件使用普通 Put；达到该阈值自动使用分片上传，默认分片 8 MiB、并发 3。分片开始前，浏览器请求服务端为票据的精确 Key 调用 `InitiateMultipartUpload`；服务端先把返回的 OSS `uploadId` 持久化再返回，若持久化失败则立即 Abort，确保紧急取消和过期清理不依赖手机仍在线。浏览器把 checkpoint 绑定 `uploadId + ticketId + fileFingerprint` 存于 IndexedDB。`fileFingerprint` 为“文件大小 + lastModified + 首尾各最多 1 MiB 内容”的 SHA-256；恢复时必须重新匹配，避免把另一文件续传到旧票据。
6. STS 剩余不足 3 分钟时，浏览器凭 `HttpOnly` 匿名会话 Cookie 刷新同一会话所属 ticket 的凭据。正常二维码轮换、活动 `ended` 或“停止接收新文件”不影响已签发 ticket；这些 ticket 可在 `accept_until` 前续签和完成。`accept_until` 固定为 ticket 创建后 2 小时。只有“紧急取消上传”会立即拒绝刷新和 complete，并异步 AbortMultipartUpload。
7. OSS 上传完成后，浏览器调用 `/api/uploads/{uploadId}/complete`。服务端按票据中的 Bucket/Key 执行 `HeadObject`，获取当前对象的 `versionId`、Content-Length、CRC64 和 ETag；multipart ETag 不作为内容 MD5。
8. incoming Bucket 开启版本控制。服务端在行锁内把选中的精确 `versionId` 复制到浏览器无权写入、每次冻结都使用随机唯一名称的 `quarantine/{ticketUuid}/{random}` Key，并记录复制结果的精确 `versionId`；处理链只读取这个冻结版本。冻结成功后，在同一数据库事务中把 ticket 标记为 `uploaded`、创建唯一 photo 和 media job。版本化 Bucket 不依赖“禁止覆盖”请求头。
9. OSS 回调只作为快速通知，不是唯一事实源。服务端对原始 body 验签，公钥 URL 仅允许阿里云官方 HTTPS 主机、禁止重定向并缓存公钥；限制回调 body 大小。业务关联只用 Bucket/Key 查询服务端票据，不信任客户端提供的 eventId/uploadId 等自定义字段。回调在 5 秒内幂等响应，丢失时由 complete 和定时对账补齐。
10. Worker 通过隔离沙箱处理冻结对象，成功后把 attempt 专属派生图写入 publish Bucket，并以带 generation 的 CAS 事务将照片切换为 `published`。
11. 公开照片墙的 SSE 同时传输 `photo.published`、`photo.hidden`、`photo.restored` 和 `photo.trashed`。客户端按单调 `event_sequence` 补齐断线期间的新增和 tombstone，而非只拉取新增照片。

推荐对象 Key：

```text
incoming/{randomShard}/{eventUuid}/{ticketUuid}/{uploadUuid}.{sourceExt}
quarantine/{randomShard}/{ticketUuid}/{frozenUuid}.{sourceExt}
publish/{randomShard}/{eventUuid}/{photoUuid}/thumb.webp
publish/{randomShard}/{eventUuid}/{photoUuid}/display.webp
publish/{randomShard}/{eventUuid}/{photoUuid}/download.jpg
```

Key 不包含用户可控路径、顺序活动 ID 或完整原文件名。每个 ticket 独占一个不可预测目录，目录内只允许它的唯一 source Key；原文件名只作为经过长度限制、Unicode 规范化和转义的数据库元数据保存。incoming 开启版本控制后，OSS 的“禁止覆盖”请求头不会阻止同 Key 产生新版本，因此清理器必须以该票据随机目录作为精确 `prefix` 列出并核对 source Key 的全部 `versionId`，冻结成 tombstone 后逐版本删除；不得把该权限扩大到活动前缀或 Bucket 根目录。

正常二维码轮换的“立即失效”含义是：旧 code 立即不能创建新会话，旧会话立即不能创建新 batch/ticket；已经存在的 ticket 仍在两小时 `accept_until` 内完成。管理员若确认凭据泄漏，应使用“紧急取消上传”，其影响范围和在途文件损失会在二次确认中明确显示。

## 11. 文件格式和媒体处理

### 11.1 接受格式

- 常规图片：JPEG、PNG、WebP、HEIC/HEIF、TIFF。
- RAW 家族：Canon CR2/CR3、Nikon NEF/NRW、Sony ARW、Adobe DNG、Fujifilm RAF、Olympus ORF、Panasonic RW2。

后台显示当前解码镜像版本和实际支持列表。第一版验收样本集必须至少包含上述每个常规格式和 RAW 家族的一份已知良好文件，并生成可用派生图。格式家族内的新相机变体若当前 LibRaw/libheif 版本无法解码，可进入 `unsupported`；系统不会把“保存了原片”误报为“已支持展示”。新增相机变体通过升级解码镜像和回归样本扩展。

### 11.2 处理步骤

1. 校验对象大小、ETag 和上传记录绑定关系。
2. 使用 magic bytes/真实解码识别格式，不信任扩展名或浏览器 MIME。
3. 沙箱默认限制为：单任务 2 vCPU、2 GB 内存、源文件大小两倍且最多 2 GB 的临时磁盘、256 个文件描述符、常规图片 60 秒/RAW 180 秒墙钟时间、最大 200 MP 解码像素。超过限制进入 `quarantined`，不自动发布。
4. 保留私有原片；公开派生文件删除全部 EXIF/XMP/IPTC。拍摄时间、像素尺寸和照片编号作为数据库字段按页面需要单独显示，GPS、机身序列号永不公开。
5. 应用 EXIF 方向和 ICC 色彩配置，输出 sRGB。
6. 常规图片用 libvips/Sharp 生成派生图；RAW 使用固定版本 LibRaw。若完整 RAW 解码失败但存在宽或高至少 2,000 px 的内嵌 JPEG，可用该预览生成展示图并把处理来源标为 `embedded_preview`；低于阈值则标记 `unsupported`。
7. 生成缩略图、照片墙展示图和公开下载 JPEG；不放大比目标尺寸更小的源图。
8. 水印开启时应用于展示 WebP 和公开下载 JPEG，不应用于缩略图或私有原片。
9. 全部必需派生图写入成功后才自动发布。

派生规格固定为：缩略图最长边 480 px、WebP quality 75；展示图最长边 2,400 px、WebP quality 82；下载 JPEG 最长边 6,000 px、JPEG quality 92、4:2:0 progressive。所有规格保持宽高比、输出 sRGB 且不放大源图。变更这些值需要创建新的派生规格版本并按需重建，不在实现时静默调整。

无法解码的 RAW 保留原片并标记 `unsupported`，管理员可下载原片、重新处理或上传配套 JPEG。失败不会阻塞同批其他照片。

## 12. 数据模型

主要实体如下：

| 实体 | 关键内容 |
| --- | --- |
| `administrators` | 用户名、密码哈希、角色、状态、最后登录时间 |
| `admin_sessions` | 会话哈希、管理员、过期时间、撤销时间 |
| `storage_config_versions` | OSS 位置、加密凭据、状态、测试结果、版本 |
| `template_versions` | 模板键、版本、默认配置 |
| `events` | slug、生命周期状态、上传窗口、活动信息、模板版本、存储版本、样式/功能配置、浏览量 |
| `event_assets` | 活动封面/移动封面/Logo/水印的独立对象 Key、版本和保留状态 |
| `event_view_sessions` | 活动、匿名访客 Cookie 哈希、30 分钟统计窗口；用于近似去重浏览量 |
| `event_change_log` | 活动内单调 sequence、照片公开/隐藏/恢复/回收事件；用于 SSE 断线补偿 |
| `upload_tokens` | 令牌哈希、活动、有效期、撤销时间、使用策略 |
| `upload_sessions` | 匿名会话哈希、来源令牌、活动、`active/draining/revoked` 状态、有效期 |
| `upload_batches` | 会话、活动、创建时间和汇总状态 |
| `upload_tickets` | 批次、文件声明、对象 Key、STS/接收过期时间、上传状态、冻结 versionId/CRC64/字节数 |
| `photos` | 唯一 ticket、活动、稳定照片编号、原文件元数据、尺寸、拍摄/发布时间、公开状态、回收前状态、排序游标 |
| `photo_variants` | variant、Bucket/Key/versionId、格式、尺寸、字节数、CRC64、ETag |
| `media_jobs` | 唯一照片/任务类型、状态、重试次数、租约 generation、attempt 和错误摘要 |
| `deletion_tombstones` | 删除目标、每个 OSS 版本/variant 清理结果、重试状态和完成时间 |
| `audit_logs` | 操作者、动作、目标、前后摘要、IP、时间 |

`upload_tickets` 是上传阶段唯一事实源。票据状态为 `issued → uploading → uploaded`，以及终态 `expired`、`aborted`、`rejected`。只有服务端冻结对象成功后，才在同一数据库事务中把 ticket 改为 `uploaded` 并创建一条以 `ticket_id` 唯一约束的 photo；photo 不重复保存 `ticketed/uploading` 状态。

照片状态机：

```mermaid
stateDiagram-v2
    [*] --> processing
    processing --> published
    processing --> failed
    processing --> unsupported
    processing --> quarantined
    failed --> processing: 管理员重试
    unsupported --> processing: 解码器升级/重试
    quarantined --> processing: 管理员确认后重试
    published --> hidden
    hidden --> published: 恢复
    published --> trashed
    hidden --> trashed
    trashed --> published: 恢复到回收前状态=published
    trashed --> hidden: 恢复到回收前状态=hidden
    trashed --> deleted: 保留期结束
```

公开查询只返回 `published`。进入 `trashed` 时保存 `pre_trash_state`，恢复必须回到原状态，避免把原本隐藏的照片误公开。回收站默认保留 30 天；永久删除使用可重试 tombstone 工作流：先冻结照片并取消/等待处理任务，再逐项删除 incoming 的全部版本、quarantine、publish variants，确认完成后才置 `deleted`。审计记录不随照片删除。

任务入队和 photo 状态变化在同一 PostgreSQL 事务完成，并使用唯一约束防止重复任务。Worker 租约带递增 `generation`；提交结果时必须 CAS 匹配当前 generation，过期 Worker 无法覆盖新任务。每次处理写入 attempt 专属 Key，只有胜出事务引用其 variants；失败 attempt 由清理器回收。

每张照片在活动内获得单调且不复用的 `display_number`。公开“最新”固定按 `published_at DESC, id DESC` 排序。公开搜索支持照片编号精确/前缀匹配和规范化文件名 basename 的不区分大小写包含匹配；原始文件名只在后台显示，公开搜索结果不回显文件名。浏览量按活动与匿名 Cookie 每 30 分钟最多计一次，是近似指标而非唯一人数。

## 13. 主要 API 边界

### 13.1 公开 API

- `GET /api/public/events/{slug}`：公开活动信息和功能开关。
- `GET /api/public/events/{slug}/photos?cursor=&query=`：已发布照片游标分页和文件名/编号搜索。
- `GET /api/public/events/{slug}/photos/{photoId}`：已发布单张详情和前后相邻照片游标；不可见时返回 `404`。
- `POST /api/public/events/{slug}/photo-assets`：仅为当前照片墙挂载/预加载窗口内至多 80 张照片批量刷新 5 分钟缩略图 URL；逐张重验活动与照片可见性，不刷新全量照片集。
- `GET /api/public/events/{slug}/stream?afterSequence=`：SSE 增量和 tombstone 事件；重连按 sequence 补齐。
- `GET /api/public/events/{slug}/changes?afterSequence=`：与 SSE 使用同一变化日志投影的 JSON 增量；仅在 SSE 连续失败 30 秒后供客户端每 15 秒降级轮询。
- `POST /api/public/photos/{photoId}/download`：仅在公开下载开关开启时生成 2 分钟高清下载地址。
- 列表/详情返回的缩略图和展示图 URL 有效期 5 分钟；每次签发前重新校验照片和活动可见性。照片墙只为当前挂载/overscan 窗口在到期前 30 秒批量刷新缩略图，查看器打开或切换照片时重新获取展示图。

### 13.2 上传 API

- `POST /api/upload/events/{slug}/sessions`：用 Fragment 中的 bootstrap code 换取匿名上传 Cookie，返回活动和有效上传规则。
- `POST /api/upload-batches`：创建当前匿名会话可见的批次。
- `GET /api/upload-batches/{batchId}`：用 Cookie 恢复本会话批次的逐文件上传/处理/发布结果。
- `POST /api/upload-batches/{batchId}/tickets`：为文件声明创建票据、精确对象 Key 和 15 分钟 STS。
- `POST /api/uploads/{uploadId}/credentials`：用匿名会话 Cookie 为该会话拥有的同一 Key 刷新 STS，不创建新票据。
- `POST /api/uploads/{uploadId}/multipart`：服务端为该票据的精确 Key 幂等初始化或返回已记录的 OSS multipart uploadId；持久化失败时立即 Abort。
- `POST /api/uploads/{uploadId}/complete`：完成确认和 `HeadObject` 对账。
- `POST /api/oss/callback`：OSS 回调验签和幂等入队。

### 13.3 管理 API

- 登录/退出、管理员和会话撤销。
- 活动 CRUD、样式深拷贝、受约束的状态切换、二维码和上传令牌轮换/紧急取消。
- 照片筛选、批量隐藏/恢复/回收、重试处理、原片下载。
- OSS 配置读取（掩码）、创建版本、测试和设为默认。
- 审计日志查询。

API 使用按角色授权的服务层，页面组件不能直接绕过权限访问数据库。

## 14. 错误处理

| 场景 | 系统行为 |
| --- | --- |
| 上传令牌无效/过期/撤销 | 阻止选择和申请票据，提示联系管理员获取新二维码 |
| 文件超限或格式不支持 | 上传前逐文件标记，不影响同批合法文件 |
| 网络中断 | 保留 multipart checkpoint，恢复后只续传未完成分片 |
| STS 即将/已经过期 | 在 ticket `accept_until` 前，用匿名会话 Cookie 为它拥有的同一 Key 刷新 15 分钟最小权限凭据并继续 checkpoint |
| 二维码正常轮换/活动结束 | 禁止旧会话创建新票据；既有 ticket 在两小时宽限内继续，不与“立即禁止新上传”冲突 |
| 紧急取消上传 | 立即拒绝票据刷新/complete，服务端清理未完成 multipart；页面说明在途文件需要重新上传 |
| OSS 回调丢失 | 客户端 complete + 定时 HeadObject 对账，不依赖单一回调 |
| 重复 complete/回调 | 以 uploadId、唯一 ticket/photo 和任务唯一约束幂等处理，不重复创建照片或任务 |
| complete 后原 Key 被覆盖 | Worker 只读取服务端冻结的精确 version/quarantine Key，浏览器后续覆盖不影响处理对象 |
| RAW 解码失败 | 原片保留私有，状态和错误摘要对管理员可见，可重试 |
| 派生图部分写入失败 | 不发布，任务按退避策略重试并清理不完整 variant |
| SSE 中断 | 客户端用最后 sequence 重连并补齐新增与 tombstone；30 秒无法重连后每 15 秒轮询变更日志 |
| OSS 新配置测试失败 | 保持旧版本生效，不切换生产活动 |
| 管理员误删 | 进入 30 天回收站并记录回收前状态；恢复到原状态，永久删除记录审计日志 |
| 隐藏/回收公开照片 | 对 `live/ended` 活动，5 秒内通过 SSE/tombstone 从已打开页面移除，深链立即 `404`；已签展示 URL 最长还可使用 5 分钟。`archived` 内容只读，必须先恢复到 `ended` 才能修改 |

上传页采用逐文件状态，不用一个失败终止整个批次。所有面向用户的错误包含可执行的下一步，内部堆栈和凭据不返回浏览器。票据查询和刷新同时校验 `HttpOnly` 匿名会话 Cookie 与 ticket 所属会话；批次状态接口不返回 STS 历史值。

## 15. 安全设计

- 两个 Bucket 均开启阻止公共访问，禁止匿名写入和 List。
- incoming Bucket 开启版本控制；浏览器只得到 15 分钟、最小权限、精确对象 Key 的 STS。永久 AccessKey 永不下发，临时 AccessKey Secret 只在票据有效期内存在于内存并由 SDK 使用。
- OSS CORS 只允许正式网页的精确 HTTPS Origin 和实际所需方法/头；CORS 不作为鉴权手段。
- 二维码 bootstrap code 和匿名会话 ID 使用至少 128-bit CSPRNG 随机值，数据库只保存带独立 pepper 的 HMAC；code 仅位于 Fragment，换取会话后立即清除。支持过期、撤销和轮换。
- 按令牌、活动、IP、设备、文件数和总字节数限流；异常频率可触发验证码或临时封禁。
- 管理登录限流并记录失败；敏感修改要求有效会话和 CSRF 防护。
- 展示 URL 最长 5 分钟、公开下载 URL 2 分钟、管理员原片下载 URL 2 分钟；签发时重新校验状态。原片下载仅管理员可申请并写入审计日志。
- 公开派生图移除 GPS 等敏感 EXIF，应用严格 CSP、安全响应头和 HTTPS。
- 凭据、令牌、签名 URL 和原始回调内容在日志中脱敏。
- 定期清理过期票据、未完成 multipart、孤儿对象、失败隔离对象、到期回收站文件，以及保留期已满且未绑定的旧封面/Logo/水印资产。incoming 的版本枚举必须使用票据独占随机目录作为 `oss:Prefix`，并在应用层拒绝返回 Key 不等于票据 source Key 的结果；活动素材和失败复制产生的孤儿只按数据库记录的精确 Key/versionId 清理。
- 配置 OSS 存储、请求量、出网流量和费用告警。
- 回调按 OSS 官方流程校验原始请求签名；公钥获取使用固定官方 Host allowlist、HTTPS、无重定向、短超时和缓存，禁止把任意请求头 URL当作可访问地址。
- 解码沙箱无网络、无云凭据、非 root、只读根文件系统并带 seccomp/资源限制；镜像固定依赖版本并纳入漏洞扫描和定期升级。
- 隐藏/回收后不再签发新 URL，深链立即不可见。V1 接受已签展示 URL 在剩余 TTL（最多 5 分钟）内仍可能被访问；需要即时撤销时必须进一步引入 CDN purge 或代理流式鉴权，不在第一版声称瞬时撤销。

## 16. 性能和容量目标

- 验收基线环境为应用/Worker 合计至少 8 vCPU、16 GB RAM，PostgreSQL 使用 SSD，OSS 与服务器同 Region。低于该配置时功能不变，但不承诺以下时延指标。
- 设计容量：单场 10,000 张已发布照片、20 名同时上传人员和 300 条同时在线的 SSE 观看连接。
- 单文件默认上限 500 MB，由负责人配置；上传不经过业务服务器。
- 公开列表使用稳定游标和复合索引，不使用大偏移分页；10,000 张数据下照片列表 API p95 小于 500 ms（不含图片下载）。
- 首屏只加载封面和缩略图；查看时再加载展示图，明确下载时才请求高清 JPEG。
- 图片设置准确宽高和响应式 `srcset`，避免布局偏移与无谓流量。
- 照片墙虚拟化，已渲染照片节点最多 80 个；景深一次最多影响 40 个节点。在桌面 Chrome 的基线设备上，打开/关闭查看器动画不出现超过 100 ms 的主线程长任务；持续动画目标为 50 FPS 以上。
- JPEG/PNG/WebP/HEIC/TIFF 与 RAW 使用两个独立队列和并发配额。对不超过 50 MB 的常规图片，从冻结完成到 `published` 的 p95 小于 20 秒；对不超过 100 MB 且可解码的 RAW，p95 小于 120 秒。RAW 队列满载时，常规图片指标仍需满足。
- SSE 发布/隐藏/恢复/回收事件在数据库提交后 5 秒内到达已连接客户端；重连可从最后 sequence 无缺口补齐。
- 数据库和 OSS 写入均幂等；任务采用租约、心跳、重试和死信状态。

## 17. 测试策略

### 17.1 单元测试

- 完整权限矩阵、活动合法/非法状态转换、归档前置条件、二维码 code/匿名会话的哈希、`active/draining/revoked`、空闲过期和 ticket 驱动的延期。
- 上传票据与照片的唯一关系、回收前状态恢复、任务 fencing/CAS、对象 Key、有效上传上限继承、文件规则和游标分页。
- 齐边行布局算法：多种宽高比、少量图片、最后一行、分页边界和响应式宽度；非最后行最大内部空槽不得超过配置间距 1 px。
- 景深交互状态和 reduced-motion 降级。
- OSS 配置 AES-GCM nonce/AAD、双钥轮换、掩码、版本切换和连接测试结果处理。

### 17.2 集成测试

- PostgreSQL 状态+入队原子事务、递增租约 generation、过期 Worker 被 CAS 拒绝、幂等回调和 complete 对账。
- 使用开启版本控制的隔离 OSS Bucket 验证 STS 精确 Key 最小权限、普通/分片上传、checkpoint 恢复、冻结精确 version、CORS、短期签名下载和配置轮换；明确验证浏览器不能 List/Get/Delete/写入其他 Key。
- 回调测试覆盖合法签名、篡改 body、非官方公钥 URL、重定向、超大 body、伪造业务字段和重复回调。
- 使用固定样本集测试 JPEG、PNG、WebP、HEIC、TIFF 和每类声明支持的 RAW。
- 验证恶意扩展名、截断文件、超大像素、错误 ICC/EXIF、解码超时被隔离，并验证沙箱没有网络或云凭据。

### 17.3 端到端测试

- 负责人初始化、创建管理员、登录和权限拒绝。
- 创建活动、设置封面焦点、深拷贝样式资产、生成两个二维码、上传、自动发布、隐藏和恢复。
- 手机窄屏批量上传、刷新后仅恢复本匿名会话批次、网络中断续传、正常二维码轮换后旧代码不能创建新票据但已有 ticket 可完成、紧急取消会终止在途票据。
- 活动 `draft/live/ended/archived` 的公开、上传和恢复行为；存在非终态 ticket/job 时归档必须被拒绝，归档后照片修改必须被拒绝。
- 公开端游标加载、实时新增和 tombstone、功能开关的 UI/API 双重执行、搜索、单张深链/相邻照片、全屏景深、高清下载和 SSE 降级。
- `hidden → trashed → restore` 仍为 hidden；published 的深链在隐藏后立即 `404`，已打开列表 5 秒内撤下。
- OSS 新配置测试失败时旧配置继续服务。

### 17.4 性能与视觉测试

- 在第 16 节基线环境验证 10,000 条照片元数据的 p95 API、首次渲染、搜索和虚拟化长列表滚动。
- 20 名并发上传人员、300 条 SSE 连接和 RAW 队列满载时普通图片发布时延测试。
- 桌面、iOS Safari、Android Chrome 的响应式截图和交互测试。
- 自动测量照片墙非最后行内部最大空槽，阈值为间距加 1 px；最后行只验证不拉伸、不打乱顺序。
- 动画期间验证第 16 节长任务/FPS 指标；`prefers-reduced-motion` 验证 120 ms 淡入淡出且无 transform/blur。

## 18. 部署和运维

使用 Docker Compose 部署以下服务：

- `web`：Next.js Web/API。
- `worker`：媒体编排、任务队列和生命周期清理；使用独立最小权限 RAM 身份。
- `decoder-sandbox`：由 Worker 按任务启动的无网络解码镜像，不包含云凭据。
- `postgres`：可使用现有托管 PostgreSQL；若自建则独立持久卷和自动备份。
- `nginx`：现有服务器上的 HTTPS 入口。

部署环境只保存数据库连接、会话密钥、OSS 配置加密主密钥和初始负责人一次性令牌。OSS 业务参数在后台维护。

上线前需要：

- 域名 DNS 和 TLS。
- 两个私有 OSS Bucket、incoming/publish 版本控制、incoming 1 天后中止未完成 multipart 的规则、按职责拆分的 RAM/STS 角色、精确 CORS 和其他生命周期规则。
- 数据库迁移、每日备份和恢复演练。
- Web/Worker 健康检查、结构化日志、失败任务和费用告警。
- `/health/live` 只证明进程存活；`/health/ready` 检查数据库和队列可用性，不对外暴露 OSS 凭据或内部错误。负责人在照片管理的“处理失败”筛选查看 `failed/unsupported/quarantined` 数量与错误摘要；第一版不做独立用量仪表盘。
- Nginx 对 SSE 设置 `proxy_buffering off`、`proxy_read_timeout 75s`，应用每 25 秒发送心跳；访问日志不记录上传 bootstrap code（其本身位于 Fragment）且对签名查询参数整体脱敏。
- 验证 Linux 容器隔离、只读根文件系统、非 root、no-new-privileges、seccomp 和 decoder 无网络策略实际生效。

## 19. 验收标准

1. 管理员能创建活动、配置独立封面/主题并分别生成观看和上传二维码。
2. 样式复制会深拷贝品牌资产，不依赖源活动照片；删除源照片或源活动不破坏新活动封面。
3. 旧上传二维码轮换后立即无法建立会话或新票据；既有 ticket 可在两小时宽限内完成。紧急取消则拒绝刷新/complete 并清理未完成 multipart，公开观看链接始终不受影响。
4. 手机能批量上传列明的常规格式和各 RAW 家族验收样本；500 MB 默认上限按系统→活动→令牌取最小值，大文件支持校验本地指纹后的断点续传。
5. 原片和冻结对象只存在于私有存储；公众只能在照片 `published` 且对应功能开关开启时获得短期派生图/高清 JPEG 地址。
6. 合法常规图片处理完成后自动进入照片墙；RAW 进入独立队列，不突破第 16 节普通图片发布 p95。
7. OSS 回调缺失、重复、字段伪造或公钥 URL 异常均不会丢失、错误关联或重复发布照片；complete 后覆盖原 Key 不改变 Worker 冻结版本。
8. 照片墙在不同宽度和混合宽高比下，非最后行最大内部空槽不超过设定间距 1 px；最后行不拉伸、不打乱顺序。
9. 每张照片均可触发 C「景深镜头」查看器；`prefers-reduced-motion` 模式使用无 transform/blur 的 120 ms 淡入淡出。公开下载关闭时 UI 和 API 均禁止下载，其余浏览功能完整。
10. 单场 10,000 张照片时页面使用稳定游标、懒加载和最多 80 个照片 DOM 节点，并达到第 16 节 API/动画基线。
11. `draft/live/ended/archived` 的公开、上传和恢复行为符合第 5.4 节；普通管理员不能执行负责人专属动作，所有敏感操作均有审计记录。
12. OSS 新配置未通过版本控制、未完成分片生命周期、权限、CORS 和读写删除测试时不能替换现有生产配置；数据库永不回显长期 Secret。
13. `live/ended` 活动隐藏/回收照片后，深链立即 `404`、已打开客户端 5 秒内撤下，系统不再签发新 URL；规格明确接受旧 URL 最长 5 分钟残留。`archived` 活动禁止修改照片，恢复到 `ended` 后适用相同规则。
14. `hidden → trashed → restore` 恢复为 hidden，`published → trashed → restore` 恢复为 published；30 天后 tombstone 确认所有 OSS 版本和 variants 删除完毕才进入 `deleted`。
15. 匿名上传页刷新后只能恢复本设备会话的批次，不能读取使用同一二维码的其他设备批次。
16. 解码样本在无网络、无云凭据的非 root 沙箱中运行；超时、超像素或内存超限只隔离当前照片，不影响 Worker 主进程和其他任务。
17. 存在非终态 ticket、processing photo 或活跃 media job 时不能归档；匿名会话的实际过期时间始终晚于其最后一个 ticket 的 `accept_until` 至少 10 分钟。

## 20. 实施顺序

1. 项目基础、数据库、管理员鉴权与权限。
2. OSS 配置版本和安全上传票据。
3. 活动、模板配置和双二维码。
4. 常规图片上传、Worker 派生图和自动发布闭环。
5. 公开齐边照片墙、实时更新、查看器和高清下载。
6. RAW/HEIC/TIFF 解码、分片续传和失败管理。
7. 批量管理、审计、回收站、失败任务和运维完善。

该顺序先建立可验证的 JPEG 端到端闭环，再扩展重媒体格式，避免同时调试上传、RAW 解码和复杂交互。

## 21. 阿里云实现依据

- [Browser.js 授权方式：STS 支持 multipart/resumable，Post Policy 不支持](https://help.aliyun.com/en/oss/developer-reference/authorize-access-6)
- [STS AssumeRole：DurationSeconds 最小 900 秒](https://help.aliyun.com/en/ram/developer-reference/api-sts-2015-04-01-assumerole)
- [OSS 分片上传及各操作 RAM 权限](https://help.aliyun.com/en/oss/user-guide/multipart-upload)
- [OSS Callback 验签和失败语义](https://help.aliyun.com/en/oss/developer-reference/callback)
- [OSS 数据校验](https://help.aliyun.com/en/oss/user-guide/data-verification/)
- [OSS CORS 配置](https://help.aliyun.com/zh/oss/user-guide/configure-cross-origin-resource-sharing/)

这些链接只约束云产品接口事实；业务状态机、宽限期、URL TTL、媒体规格和性能阈值以本文为准。
