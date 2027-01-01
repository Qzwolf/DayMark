# DayMark 后端

## 本地启动

在 `backend/` 运行以下命令。首次构建需要联网拉取镜像与 Maven 依赖。

```sh
docker compose up --build -d
docker compose logs -f api
```

API 地址为 `http://localhost:8080`。PostgreSQL 使用 5432，Redis 使用 6379，MinIO API 使用 9000，控制台使用 9001。Compose 自动创建私有桶 `daymark`，API 启动时由 Flyway 执行迁移。运行 `docker compose down` 停止服务并保留数据卷。

默认端口仅绑定本机，数据库与 MinIO 的开发账号为 `daymark`，密码为 `daymark-local`。这些默认值仅供本地测试。可在 `.env` 配置 `DB_PASSWORD`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`、`S3_BUCKET`、`S3_ENDPOINT`、`JWT_SECRET`。未配置 JWT 密钥时每次启动生成新的随机密钥，旧令牌将失效。持久环境应设置独立高熵密钥（至少 32 字节），启用 HTTPS，替换开发凭据并限制桶权限。

若使用本机 JDK 17 和 Maven 3.9，可单独运行依赖服务和 API。

```sh
docker compose up -d postgres redis minio bucket
mvn spring-boot:run
```

## API

请求体使用 JSON。除注册、登录、刷新外，均须发送 `Authorization: Bearer <accessToken>`。用户身份由 JWT 确定。

| 方法与路径 | 请求及返回约定 |
| --- | --- |
| POST /api/v1/auth/register | `email`、`password`。成功 201，邮箱已占用 409。认证密码至少 8 字符，最多 72 个 UTF-8 字节。 |
| POST /api/v1/auth/login | 同注册。返回 `accessToken`（900 秒）、`refreshToken`（30 天）、`expiresIn`（访问令牌秒数）及 `kdfSalt`（8 个随机字节的 Base64）。 |
| POST /api/v1/auth/refresh | 仅传 `refreshToken`，返回与登录相同的字段。刷新令牌无状态，旧令牌在过期前仍有效。 |
| GET /api/v1/sync/vault | 返回当前账号的 `passwordWrap` 和 `recoveryWrap`。没有设置过密钥封装时返回 404。 |
| POST /api/v1/sync/vault | 首次提交 `passwordWrap` 和 `recoveryWrap`，各为最多 4096 字符的非空加密封装。成功 201，已有封装或历史日记时 409。 |
| POST /api/v1/sync/push | 每批 1–100 条，返回 `newVersion` 及冲突 UUID 数组 `conflicts`。 |
| GET /api/v1/sync/pull?cursor=0&limit=50 | 返回 `changes`、`nextCursor`、`hasMore`。每条含 `id`、`encryptedPayload`、`iv`、`syncVersion`、`isDeleted`。limit 范围 1–200。 |
| POST /api/v1/media/presign-upload | 传 `diaryId`、`fileIv`、`sizeBytes`。返回 `id`、`ossKey`、`uploadUrl`、`expiresIn`（300 秒）。 |
| GET /api/v1/media/{id}/presign-download | 用上传时返回的媒体 `id` 换取 `downloadUrl` 和 `expiresIn`（300 秒）。附件不属于当前用户或所关联日记已删除时返回 404。 |
| GET /api/v1/context/weather?lat=31.23&lng=121.47 | 经纬度四舍五入至两位，按坐标缓存 30 分钟。未命中调用模拟天气与逆地理编码服务，响应含 `mock: true`。客户端应先降低坐标精度并取得定位授权。 |

认证密码必须与客户端 E2EE 主密码分离。主密码、恢复密钥、明文日记和附件不得发送至 API。客户端解码盐值后在本地派生密钥。服务端将 AES-256-GCM 密文和 IV 作为不透明字符串保存，无法验证其是否真实加密。

首次开启同步时，客户端分别使用主密码派生密钥和恢复密钥封装同一个日记加密密钥。服务端只保存这两份加密封装，创建时与推送共用用户行锁。多个设备并发创建时，仅首次提交生效。收到 409 后重新读取现有封装并在本地解锁。如果账号已有日记但没有封装，应暂停同步，避免以新密钥写入旧资料库。

### 同步

推送格式示意，尖括号内容由客户端替换为实际密文和 IV。

```json
{
  "changes": [{
    "id": "244d7f15-b9ab-482c-965a-28df09235647",
    "baseVersion": 0,
    "encryptedPayload": "<Base64 ciphertext with authentication tag>",
    "iv": "<Base64 IV>",
    "isDeleted": false
  }]
}
```

- 新条目使用客户端生成的 UUID 和版本 0。更新时传该条上次确认的版本。删除时传 `isDeleted: true`，密文和 IV 可均传空字符串。删除标记参与同步和冲突检查。
- 事务按用户加行锁。成功项共享一个新版本，冲突项保留云端内容。全部冲突时返回原版本。重复 UUID 或超过用户当前版本的基线会使整批返回 400 并回滚。
- 拉取按版本、UUID 升序返回各条最新状态。首次使用 0，随后原样传回 `nextCursor`。同版本跨页时游标为 `版本:UUID`。本地应用数据并保存游标应在同一事务内完成。不要将推送结果的 `newVersion` 直接用作拉取游标，否则可能跳过其他设备的更新。
- 冲突时保留本地修改，拉取云端密文并在客户端解密、合并。用最新记录版本重试。

### 图片直传

先同步日记，再给自己未删除的日记申请签名。图片在客户端压缩为 WebP 后加密。按密文字节数申请，默认上限 10 MiB。直接向原始 URL 发送二进制 PUT，保持签名的 Host 和 Content-Length，不附加 API 的 Bearer 令牌。预签名时写入的媒体元数据仅代表已申请上传。上传成功后将引用写入加密日记并再次同步。

下载时从解密后的日记引用中读取服务端媒体 ID，申请短期 GET 地址后直接取得密文，在本地解密。预签名地址有效期内可重用，禁止写入日志或作为永久引用存入日记。软删除后不再签发新地址，已签发的地址在到期前仍可能有效。

真机联调需将 API 和 MinIO 映射到设备可达的受信任网络地址，并在签名前设置客户端可访问的 `S3_ENDPOINT`。签名后修改主机会导致校验失败。

## 测试

```sh
mvn test
mvn package
mvn "-Dtest=PostgresIT" test
```

前两条命令不依赖外部服务。第三条使用真实 PostgreSQL，请通过 `DB_URL`、`DB_USER`、`DB_PASSWORD` 指向专用测试库，默认连接本地 Compose 数据库。集成测试会执行迁移、创建测试用户并验证并发写入、冲突隔离、回滚、分页、JWT 和预签名生成。天气单元测试模拟 Redis，预签名测试不发起实际对象上传。
