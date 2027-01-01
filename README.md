<p align="center">
  <img src="mobile/assets/icon.png" width="96" height="96" alt="DayMark 晨光书页图标">
</p>

<h1 align="center">DayMark</h1>

<p align="center"><strong>一事一条，一天一页。</strong></p>

<p align="center">
  <a href="mobile/README.md">移动端指南</a> ·
  <a href="backend/README.md">后端部署与 API</a> ·
  <a href="docs/SPEC.md">架构与设计目标</a>
</p>

DayMark 是一款面向 Android 和 iOS 的日记应用。写下几句话、添一张照片，应用会自动记下时间。日记默认保存在手机上，无需注册，离线也能写作、搜索和回顾。需要在多台设备之间同步时，可以自行部署后端，开启端到端加密同步。

## 一天怎么记

在日历里选一天，或点时间线上的 **编辑当天**，就能在同一页看到当天的全部记录。

| 时间 | 记录示例 |
| --- | --- |
| 07:12 | 河边的玉兰开了第一朵。 `#散步` |
| 12:30 | 外婆说，做葱油面要把葱白和葱绿分开下锅。 `#食谱` |
| 18:46 | 下班又绕去河边，这次带了相机。 `#散步` `#摄影` |

点 **再写一条** 继续记。每条记录都能单独加照片、改标签、改期或删除，同一分钟写下的两条记录也彼此独立。改完点 **全部保存**，所有修改会一起写入本机。保存前可以撤销改期和删除。

## 找回一条记录

- **按标签看**　在上面的例子里，点 `#散步` 就能看到早晚两次散步的记录。标签会自动形成栏目，同一条里重复使用同一个标签只计一次。
- **按关键词找**　搜索「葱油面」，点开午间那条记录就能定位到 12:30，上下滚动还可以看当天的其他内容。
- **按日期回顾**　日历用圆点标出有记录的日期。通过「往年今日」查看不同年份的同月同日，也可以只选某一年。补写或改期会改变日记的归属日期，原始创建时间保持不变。

## 快速运行

### 只在本机记日记

准备 Git 和 Node.js 24 LTS（24.3 或更高的 24.x 版本），运行以下命令。

```sh
git clone https://github.com/Qzwolf/DayMark.git
cd DayMark/mobile
npm ci
npm start
```

让手机和电脑连接同一局域网，安装兼容 Expo SDK 58 的 Expo Go。Android 用 Expo Go 扫码，iOS 用系统相机扫码。

如果已配置模拟器，也可以在 `mobile/` 运行 `npm run android`，或在装有 Xcode 的 macOS 上运行 `npm run ios`。要构建可独立运行的 Android 安装包，请看[移动端指南](mobile/README.md#android-独立安装包)。

### 在多台设备间同步（可选）

以下示例使用 Docker Compose 和 Android Studio 模拟器。在仓库根目录打开 PowerShell，确保已安装移动端依赖，并先停止上一步的开发服务器。

```powershell
cd backend
$env:S3_ENDPOINT = "http://10.0.2.2:9000"
docker compose up --build -d

cd ../mobile
$env:EXPO_PUBLIC_API_URL = "http://10.0.2.2:8080"
npm run android
```

等 API 启动后，在 **设置 → 加密云同步** 注册或登录，另设同步主密码并保存恢复密钥。首次开启时，本机已有的日记和图片也会同步。若两台设备同时修改一条记录，应用会保留两个版本，可搜索 `[同步冲突]` 查找本地副本。

示例中的地址和默认凭据仅用于本地开发。正式部署需更换凭据，为 API 和对象存储配置设备可访问的 HTTPS 地址。详见[后端部署与 API](backend/README.md)。

## 隐私与导出

| 数据所在位置 | 保护范围 |
| --- | --- |
| 手机上 | 正文和索引保存在 SQLite，照片保存在应用目录。切到后台时会遮挡日记，也可开启应用锁，使用系统身份验证解锁。当前本地数据库未启用 SQLCipher。 |
| 同步服务上 | 客户端先用 AES-256-GCM 加密正文、日期、时间、标签和照片，再上传。服务端仍可见账号、版本、删除标记和密文大小等元数据。 |
| 导出的 ZIP 中 | 包含 Markdown 文件和 WebP 照片，可按完整日期分文件，也可把历年同月同日合为一份。压缩包是明文存档，当前不支持直接导回应用。 |

> **请单独保管恢复密钥。** 如果同步主密码和恢复密钥都丢失，服务端无法帮你解密日记。卸载应用或清理数据前，建议先导出并检查存档。已启用同步时，也请确认同步完成。

## 开发与测试

| 目录 | 技术栈 | 在该目录运行 |
| --- | --- | --- |
| [mobile/](mobile/) | React Native、Expo、TypeScript、SQLite | `npm run typecheck` 和 `npm test` |
| [backend/](backend/) | Java 17、Spring Boot 3、PostgreSQL、Redis、MinIO | `mvn test`（需 Maven 3.9） |

移动端测试使用内存 SQLite，覆盖整天编辑、标签索引、导出和同步冲突。连接真实后端的跨设备测试会创建测试账号和附件，请按[移动端测试说明](mobile/README.md#验证)在独立测试环境中运行。
