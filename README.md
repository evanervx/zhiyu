# 知屿 · 家庭通识影馆

家庭试用版，Windows 和 Android 0.3.12。电视独立联网，下载视频和临时视频仅使用可识别、可写的 U 盘。手机和平板使用本机应用私有目录。Windows 为 x64 便携包，解压后运行「知屿.exe」，本地数据另存到当前用户的应用数据目录。每台设备独立，不需要 NAS、局域网服务器或平台客户端。

使用方法见 [使用说明](使用说明.txt)。仓库不含节目视频、用户凭据或发布签名。安装目录、隐藏构建目录和签名材料不应随源码压缩包分发。

## 0.3.12 投稿目录和充电封面

- 新建 B 站频道后复用首屏，按平台分页标记在后台依次读取。选集页可暂停、继续或从头读取。每页确认后把分集和下一页位置一起保存。旧版手动添加的频道在第一次联网进入相应的 B 站选集时自动补读，启动时不会扫描全库。没有返回的旧节目仍保留。
- 其他作者发布的合作投稿须核实 BV、原发布者和创作名单，继续执行推荐和权限筛选。合作投稿在参与者栏目有独立筛选入口，实际播放和下载仍核验原作者、创作名单、分集和权限。已知原发布者的家庭年龄限制同样生效。
- 32 张内置充电封面随应用提供。新收录的充电视频可缓存平台公开的 480 像素宽封面，独立于缩略图常规缓存。最多 256 张，单张最多 192 KiB。加载失败时可在下次联网进入栏目时重试。缓存不含视频或授权。
- 新增 `tests/updates.test.mjs` 和 `tests/upload-ui.mjs`。后者使用临时浏览器会话和本地接口样本，检查新建、升级、翻页、断网重开、图片解码、合作筛选和下载记录。

## 0.3.11 平台切换和播放权限

- 58 个栏目中有 49 个预置了 B 站和抖音两个来源，其他栏目保留已核实的平台。详情页可切换来源，频道管理按平台分别统计，手动关联须确认作者。主栏目负责收藏、编辑和年龄设置，按平台保存选集、上次选择和下载。已独立添加的频道保留原状。
- 画质菜单只列可核对的档位。抖音以公开分享内容和当前应用内网页资料匹配同一作品、同一作者，按文件头验证实际尺寸。Windows 使用 WebView2，原有旧分区和支持文档起始脚本的 Android WebView 可以读取该作品页给出的候选档位。网页组件不支持、返回空列表或请求超时时仍可使用已有公开片源。网页临时地址只用于在线播放。认证信息和临时播放链接不会写入片单。
- B 站普通分轨核对 1080P、720P 和标清 AVC/AAC。MP4 会检查平台列出的兼容档位，央视按点播清单展示。菜单按分辨率去重。设备与编码支持、账号授权、平台回应和网络情况均影响实际结果。
- 平台明确下架的作品保留元数据和原分集编号，未下载的标记「已下架」，完整下载保留本地入口。按单集复核，不在启动时扫描整库。B 站返回充电专属标记时显示筛选项，每次在线播放都核对本集授权、作者、分集、时长和试看限制。不给充电专属条目创建下载。

## 抖音画质核对

- 打开抖音在线节目时优先请求最高可用画质。内置片单、新增频道和单条链接走同一套核对流程。允许选择画质的公开带水印地址优先核对 1080P。若分辨率不足或暂时读不到尺寸，再核对 720P。两个地址都能识别时优先选择短边较大的视频。专用保存地址及签名地址按原样使用。
- Windows 和 Android 每条候选地址先读最多 16 KiB。若音轨靠前或索引在文件末尾，依据 MP4 结构最多再读取三段，每段最多 2 KiB。菜单合并重复尺寸，打开时可重新检查高档。手动切换后，播放器会核实解码宽高，遇到不匹配时恢复原片源。下载时独立核验，不沿用上次手动选择的档位。
- 旧下载继续优先离线播放。要看当前在线档位，请在播放栏中切换到「在线播放」。本次不会修改、更新或删除之前的本地文件。

## 0.3.9 Windows 抖音登录

- Windows 新登录默认使用知屿内的 [Microsoft Edge WebView2](https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/) 窗口。手机确认后保持窗口打开，官网需要安全验证时请在窗口内完成。知屿不代点登录、不自动刷新、不发短信，不读取二维码图像、密码或验证码。登录页不提供应用接口。
- 官方登录页和已连接后的抖音作者页、作品原网页共用知屿独立的本机 WebView2 配置。登录流程向主程序报告本机状态，不复制会话到 Electron、系统浏览器或其他应用。「已保存登录状态」仅表示已检测到本地会话。平台实际授权与视频清晰度、保存权限要分别核对。
- 旧版已登录的抖音账号可继续使用原分区。退出时同时清除知屿里这两种抖音配置的登录数据。B 站分区、日常版的离线目录和 Android 包均沿用原有方式。测试版使用独立目录，不向日常版导入登录。
- 新窗口只观察取码、查询等请求的状态和本机会话变化。识别到 HTTP 429 后暂停重开，保留窗口供本人处理。若官网用普通响应显示「访问太频繁」或「二维码失效」，以页面提示为准，请勿连续刷新。主程序缺少配套文件或无法启动引擎时会提示检查 WebView2，不自动切换到系统浏览器。
- 运行环境需有 Windows x64、.NET Framework 4.8 和 [WebView2 运行时](https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/)。运行时由系统提供，分发方式见[微软文档](https://learn.microsoft.com/zh-cn/microsoft-edge/webview2/concepts/distribution)。

## 0.3.8 Windows 抖音登录（旧版）

- 仅 Windows 的抖音登录使用独立子窗口。沿用知屿的抖音持久分区，不导入其他应用的登录信息。窗口内不提供知屿的本地接口，重复打开只激活现有窗口。B 站、节目播放和作者页继续沿用原来的显示方式。
- 扫码标题与空白占位不会触发可扫码提示。分开显示手机确认、接收结果、取消、失效、需验证码和安全验证。对官网短时显示的频率提示只在当前页面记住状态，区分取码与查询扫码结果时的 HTTP 429。
- 正常完成时让网页完成写入并复核本机状态。点击返回或关闭子窗口时再检查一次。老版本已留下本机会话但未记录连接状态时，点「去登录」先核对现有会话。上述检查不会自行联网申请二维码或短信。抖音服务器是否接受登录需要实际扫码确认。
- 用 `node tests/windows-accounts.mjs` 测试关窗、重复打开、旧状态恢复、短暂提示、结果查询受限与延迟登录。使用隔离的临时配置和本地响应，禁止使用个人账号配置运行测试。

## 0.3.7 B 站画质、抖音登录与屏幕适配

- 同一移动版覆盖手机、平板和触屏学习机。网页构建目标为 Chromium 76，不能仅凭 Android 版本判断系统 WebView 能力。按窗口尺寸和输入方式排版，横屏平板使用顶部导航，窄屏竖放使用底栏。卡片等宽、封面与文字分栏，旧 WebView 不支持弹性布局间距时，使用实测后启用的外边距规则。Android 15 及以后，移动版在共用容器中为系统栏、屏幕切口和键盘预留空间，主界面与登录页共用相同的可用区域。电视版保留方向键、焦点和 U 盘限制。
- B 站内置栏目、手动导入的作者和视频、查找更新得到的新分集共用同一流程。已登录时，在线播放选「超清」和下载会先检查普通 1080P 档。先匹配作者、BV 号、分集 CID 和时长，再验证完整的 AVC 视频、AAC 音频及两份分段索引。单集可补用同一投稿时长，多分集不借用总时长。下载另查保存权限，旧文件保持原画质。
- 播放用实际宽高，菜单按画面短边标注。普通 1080P 档也有 1920 × 960、1920 × 810 等比例，分别显示 960P、810P。可核实的首选音频地址失效时可用同一响应中的备用地址或另一条兼容 AAC 音轨。分轨暂不可用时查询完整 MP4，主动打开画质菜单可重新核对分轨。菜单刚验过的双轨可在同一登录状态、同一分集和时长下短暂复用一次，最多 45 秒。
- 优先使用标准 HTTPS 地址。特殊端口只接受平台对该分集返回的受限主机、路径和精确地址，媒体请求不带账号凭据。跨域分发跳转只允许指定节点和同一文件路径。临时地址仅在内存中使用，退出登录即清除，延迟返回的旧请求不能恢复授权。
- Windows 通过应用内播放地址提供分轨清单，Android 用 Media3 合并音视频源。Windows 离线记录保留分段索引，Android 仅传递两条轨道长度并由播放器读取文件索引。断点记录不保留临时媒体地址。分轨离线文件由知屿读取，须保留应用数据和对应视频目录。

## 平台账号和节目资料

- 在设置里连接或退出当前设备的哔哩哔哩、抖音账号。官方登录页不暴露知屿的应用接口。Windows 各平台使用独立分区。Android 支持独立 WebView 配置时按平台隔离，否则按域处理退出。本机另存是否已连接和抖音登录暂停的截止时间。B 站可核对登录有效性，抖音只确认应用中是否保留会话。
- 账号权限只用于应用内官方网页，以及 B 站固定的本人状态、节目资料和单集画质请求。认证信息不发送给媒体分发域名。用户无需复制凭据。访客仍可用原有公开片源。点击播放始终留在知屿，按授权片源播放，无法播放时给出原因。抖音候选画质可在隔离的作品页中核对。用户选择节目资料里的「查看原网页」才会看到平台网页，点「知屿播放」可以切回。画面尺寸取实际解码结果。付费、验证、平台限制以及设备兼容性都会影响可用性。下载需独立满足保存权限、支持的格式与完整性要求。
- Android 与旧版窗口的抖音登录使用官方首页。窗口变化仅调整显示区域。知屿不会自动点登录、刷新二维码或发送短信。页面有可识别的登录选项时，用户可点「验证码」或「密码」切换官方页签。Windows 的「核对登录状态」和 Android 的「已完成登录」只核对本机状态。进入页面和主动请求后，知屿的刷新按钮暂停 10 秒。
- Android 与旧版窗口区分安全验证、二维码过期、页面访问频繁，以及二维码请求单独返回 HTTP 429。限流时优先保留可用表单并暂停刷新。若主页面受限或无其他登录入口，返回设置。本机暂停重新打开 60 秒，重启时保留剩余时间，结束后不会自动重试。平台恢复时间未知。
- 标题下显示日期和可用计数，点「…」查看详情或核对最新资料。B 站按 BV 号汇总，分集不重复计数。抖音公开页的视频播放量为零时按缺失处理，点赞单列。央视优先用节目页时间，缺失时仅显示地址所含的日期。所有时间按北京时间显示。
- 片库快照在 `src/video-info.json`，只包含作品 ID、时间、计数和采集时间，不影响原片单和顺序。播放、下载、更新作品、查看详情或主动补全本页时按作品及作者校验。补全日期每次至多 20 条，允许取消，验证或访问受限时停止。最近 3,500 条更新另存本机，断网时使用本地资料。未取得的统计保留空缺。
- 对应的实现位于 `src/portal.tsx`、`src/platform-page.js`、`src/account-ui.tsx`、`desktop/accounts.ts`、`PlatformAccounts.kt`、`src/statistics.ts` 和 `src/video-data.ts`。

## 播放、下载和频道管理

- Windows 播放方式和实际分辨率放在底部音量左侧。Android 使用原生播放器底部菜单，电视还可以按遥控器上键。切换播放方式和画质时保留进度及暂停状态。失败时提示并尝试回到原片源。离线依赖可读的完整下载。
- 每集显示能核对的各档画质，当前项取解码视频短边。B 站普通 1080P 分轨的索引读取上限为每轨 256 KiB。单文件候选项核对 MP4 清单及文件头，抖音每条候选地址的文件头合计最多读 22 KiB。失败、无法识别或重复的选项不列出。央视使用点播清单的分辨率或码率。固定片源和离线文件显示实际宽高。除抖音外，设置中的默认在线画质用于首次请求。
- 播放器底部可确认下载本集、暂停、续传和重试，完成后可切到离线。电视遥控器下键操作下载，上键打开播放菜单。电视下载前可直接选择 U 盘，手机和平板仍使用应用私有目录。
- Windows 读取 [HTMLMediaElement.buffered](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/buffered) 显示已缓冲区间，Android 使用 Media3 的进度条。播放时会提前读取内容，范围随网络、码率和跳转变化。没有启用持久化视频缓存。WebView 网页、缩略图和主动下载另行存储。可参考 [Media3 的网络与缓存说明](https://developer.android.com/media/media3/exoplayer/network-stacks)。
- 设置中的频道管理支持按平台筛选、搜索、添加、修改、删除和恢复。删除会隐藏本机片库条目，保留节目、收藏关系、精选记录、进度和下载。添加时核对作者或节目身份。名称和简介等修改仅影响本机显示。官方网站未提供作品列表时可在频道里手动添加单条链接。

- Windows 由当前播放会话切换应用窗口全屏。播放器支持音量滑杆、滚轮、静音恢复和实际解码分辨率显示。内嵌平台页面不获得原生窗口权限。
- 播放、选集与下载页使用同一份任务数据。下载过程中每隔约 300 毫秒获取活动任务，完成后核对文件和存储状态。单文件按字节数计算，分轨按两条轨道的合计字节数计算，HLS 按完整分段计数。未完成的分段可计入当前接收量，续传从上一个完整分段开始。
- 新下载和续传自动选择当前支持且允许保存的最高可用画质。B 站在分轨不可用时查询完整 MP4。遇到临时故障会按原档重试，返回低于 720P 且平台列出 720P 时再核实该档。抖音优先采用专用下载地址，支持选择的标准带水印分享片源优先请求 1080P。央视多档点播按分辨率排序，同分辨率或尺寸不全时比较码率。更换分段版本时从头下载，避免拼接不同画质。
- 两个发布脚本默认输出到 `release/<版本号>/`，也可以在构建会话设置 `$env:ZHIYU_RELEASE_ROOT` 指向其他根目录，脚本会在其下新建版本号目录，升级时请先退出旧版。保留原应用标识和本地存储格式。

## 工程结构

| 位置 | 用途 |
| --- | --- |
| `src/app.tsx`、`views.tsx`、`focus.ts`、`style.css`、`adaptive.css`、`collection.css` | 首页、选集、查找、收藏、下载、设置、遥控器焦点和跨屏布局 |
| `src/channels.json`、`programs.json`、`artwork.json`、`catalog.ts`、`catalog-sources.json`、`exclusive-programs.json` | 58 个栏目，54 个有节目。作者标识、分集、原图和统计来源 |
| `src/uploads.ts`、`use-uploads.ts`、`listing.ts`、`author-page.js`、`profile.tsx` | 投稿翻页、去重、同作者校验、节目单和抖音页面 |
| `src/pictures.ts` | 原图缩略图缓存，常规 96 张、充电 256 张，单张上限 192 KiB，仅保存能解码的图片，不保存临时网址 |
| `src/manager.tsx`、`src/manager.css`、`src/directory.ts` | 频道管理、身份核对、修改和恢复 |
| `src/media.ts`、`src/playback.ts`、`src/access.ts`、`src/web-levels.ts` | 公开元数据、作者匹配、访问限制、视频地址、点播清单校验。动态媒体地址在使用时获取 |
| `android/app/src/main` | Kotlin、WebView、Media3、存储授权、下载服务及离线播放。电视和移动版共用业务逻辑 |
| `desktop/`、`src/player.tsx` | Electron 主进程、受限桥接、媒体协议、下载管理、桌面播放界面 |
| `public/` | 栏目图、头像、单集图、主题照片、图标和入口。构建时生成第三方声明 `NOTICE.txt` |
| `tests/`、`android/app/src/androidTest/` | 数据、界面、Windows 和 Android 下载及播放测试 |

## 在 Windows 上构建

Windows 登录组件的构建需要 PowerShell 7（pwsh.exe）和 .NET Framework 的 64 位 C# 编译器。推荐 Node.js 24 和 npm。首次构建使用 `-FetchSdk` 获取[锁定的 WebView2 SDK](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4402.50)，校验 SHA-512 后保存在 `.tools/webview2/`。后续构建可离线使用该文件。以下命令从项目根目录运行。新解压的源码需先安装锁定依赖。首次安装 Electron 与 Android 工具链需要可用的依赖源。

```powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd run build
npm.cmd run build:webview2 -- -FetchSdk
npm.cmd run test:webview2
npm.cmd test
npm.cmd run test:ui
node tests/layout.mjs
node tests/catalog-pages.mjs
node tests/platform-switch.mjs
node tests/upload-ui.mjs
npm.cmd run dev
```

界面测试使用本机 Microsoft Edge，在临时页面模拟设备类型和存储状态，拦截远程内容，验证布局与操作。Windows 测试使用隔离的用户目录。`tests/catalog-pages.mjs` 会翻遍各栏目的选集页，逐项核对标题、节目资料、播放键和下载键的作品编号。构建界面使用项目内的片单和主题图，无需执行任何采集命令。

`npm.cmd run test:webview2` 使用单独编译的离线测试组件和临时目录检查登录、验证、限制、关闭、重启、退出、作品和作者页。`node tests/pack-webview.mjs` 先在空白本机配置上核对随包组件，随后只在临时副本内加入测试组件。运行 `node tests/windows-accounts.mjs` 检查 Windows 旧版平台分区、固定请求、退出和重载。只用临时配置、本地响应和模拟标记。Android 端可在空白、断网的测试模拟器上为下方的 `am instrument` 命令添加 `-e accounts isolated`。这些检查不能代替本人确认登录和实际账号权限测试。

### Windows x64

需要 Python 3 和 Windows 的 `py` 启动器以 UTF-8 打包。先生成最新界面与主进程，再制作压缩包。建议在干净的输出目录执行，避免混入旧版文件。

```powershell
npm.cmd run build
npm.cmd run pack:win
$env:ZHIYU_EXE = (Resolve-Path 'release/0.3.12/知屿-Windows-x64/知屿.exe').Path
npm.cmd run test:windows
node tests/windows-accounts.mjs
node tests/pack-webview.mjs
```

Windows 包未进行 Authenticode 签名。请保留可执行文件旁的资源、组件声明和许可证。不要单独复制 exe。

### Android TV 与移动版

准备 JDK 17 和 Android SDK，包括 Platform 35、Build Tools 35.0.0 和 Platform Tools。设置 `JAVA_HOME`、`ANDROID_HOME`。脚本会优先使用本工作区已有的 `.tools/jdk`、`.tools/sdk`、`.tools/gradle-8.13`，或使用 Android 工程附带的 Gradle Wrapper 8.13。最低 API 24，界面还需要可用且较新的 Android System WebView。

```powershell
npm.cmd run build
.\scripts\android.ps1 ':app:assembleTvDebug' ':app:assembleMobileDebug'
.\scripts\release-android.ps1
```

发布脚本会重建界面，再构建、签名并检查两个 APK。电视包为 `cn.zhiyu.family.tv`，移动包为 `cn.zhiyu.family`。正式版本与调试版本的密钥不同，请用独立测试设备安装调试版本。

**保留原工作区的 `.signing` 目录和原 Windows 用户环境。** 其中密钥库的口令由 Windows DPAPI 保护。不要提交或公开该目录。换机前要在原用户环境中安排安全迁移。新的源码副本首次运行发布脚本会创建新密钥，无法据此直接覆盖已经安装的原签名版本。

## 播放与下载验证

下载测试需要可用的 FFmpeg，包含 libx264 和 AAC。可用环境变量 `FFMPEG` 指定其可执行文件的绝对路径。生成的 17 秒测试信号含单文件、HLS 和 1920×1080 AVC 与 AAC 双轨，仅进入测试目录与 Android 测试 APK。

```powershell
npm.cmd run fixtures
npm.cmd run test:offline
.\scripts\android.ps1 ':app:assembleMobileDebugAndroidTest' ':app:assembleTvDebugAndroidTest'
```

Android 测试需在专用空白 Android 模拟器安装对应的 debug 应用和 androidTest APK，再用其序列号作为 `$serial` 运行。无盘测试和系统目录授权测试应分开进行。

```powershell
adb -s $serial shell am instrument -w cn.zhiyu.family.tv.test/cn.zhiyu.family.OfflineInstrumentation
adb -s $serial shell am instrument -w cn.zhiyu.family.test/cn.zhiyu.family.OfflineInstrumentation
adb -s $serial shell am instrument -w -e tree yes cn.zhiyu.family.test/cn.zhiyu.family.OfflineInstrumentation
```

在没有账号数据的断网测试模拟器中，前两项可在 `-w` 后加入 `-e accounts isolated`。同时检查独立登录状态、二维码受限、切换验证码和密码入口，以及严格限制分轨地址的逻辑。测试只使用本地构造的页面和媒体。

最后一项仅用于模拟器临时目录，在文件选择器授权 Movies/ZhiyuQA。移动版的目录测试只能证明该存储接口可用。电视版会检查可移动卷和 USB 身份，拒绝机身存储。电视首次部署应使用真实设备验证识别、文件夹授权、续传、安全弹出及断网重开。

## 封面和收录口径

- 以原图中的 59 条推荐为准。「小Q不是导盲犬」在两个主题中出现，合并为同一栏目。4 个暂未接入的栏目保留资料与图片。详见交付目录的栏目清单。
- 每个博主栏目从自己的作品中选一张真实封面。节目取公开海报或宣传图。《寻色中国》取自新京报节目报道。栏目图片来源见 `src/artwork.json`，成品内为 `posters.json`。7 张主题图只用于栏目分类。
- 按 B 站作者 MID、抖音作者标识或央视节目页核对，投稿以 BV 号去重，分集用 cid 区分。同一 BV 的首集沿用 BV 号以保留旧版下载与进度。投稿封面优先于首帧，后续分集使用分集画面，空白画面回退到对应投稿封面。抖音作品按视频号去重，合集按集号排序。
- 作者资料页统计、公开列表条数、去重后的投稿数、可选分集数分别记录。主页可能包含付费、合作或图文。登录要求、节目下架和内容筛选都会造成差异。主页数字仅作参考，平台授权在实际播放或下载时重新检查。
- 已接入抖音主页和部分合集的应用内读取。仅在用户操作时打开指定页面，按作者、页面地址、合集标题和各卡片的作品链接匹配。页面不接入本地应用桥接。已连接平台时可复用本机网页登录状态，访客在 Windows 使用临时分区。临时图片地址不写入片单。验证或付费作品需要平台开放。官方播放器的进度读取取决于页面和设备支持。
- 建议年龄沿用清单，家长需要预览，未逐集审核。片源和图片归各自权利人所有，本工程及包供家庭自用。仅保存有权下载的内容。未包含账号共享、会员解锁或跨设备同步。

## 片单维护和检查

正常构建直接使用源码包中的已核对片单和图像，下面的联网维护流程无需在用户设备上运行。原始采集缓存、诊断输出和临时会话均留在开发工作区，不随源码包分发。

1. `scripts/sync-uploads.mjs` 逐页读取 B 站公开投稿目录。遇到请求错误时保留上次游标。`scripts/series.mjs`、`scripts/collect.mjs bili` 可提供额外候选，经 `scripts/supplement.mjs` 核对作品作者和分集。旧的 `scripts/enrich.mjs` 只用于生成候选，不直接覆盖片单。
2. `scripts/gallery.mjs`、`scripts/douyin-albums.mjs`、`scripts/douyin-episodes.mjs` 只取匹配的展示卡片。可按栏目 ID 限定范围。遇到平台验证、登录或授权要求时停止。不可将主页统计写入已收录数量。
3. `scripts/originals.mjs` 按参数 `posters`、`douyin` 或 `cctv` 核对图片。分集画面用 `scripts/inspect-frames.mjs` 检测空白。合并前核对 `.tools/catalog-v2` 中的基准片单、作者、图片、完整标记及输出差异，保留旧版备份。只有维护数据齐全时才运行 `node scripts/merge-library.mjs`。合并后重新构建并运行测试。
4. `node scripts/check-sources.mjs --all` 每栏抽查首集的媒体文件头，不会整集下载。需查看是否有 `unavailable` 或 `skipped`。指定 `ZHIYU_EXE` 后可以用 `node tests/windows.mjs --directory` 和 `node tests/windows.mjs --public planet qiuzhi zi anzhou` 分别检查更新和公开在线播放。以上均会请求外部平台。

节目资料可用 `node scripts/video-info.mjs` 加单个来源参数 `bili`、`bili-missing`、`douyin` 或 `cctv` 采集，后面可限定栏目 ID。仅在有权访问时使用，遇到平台验证或限制停止。执行 `node scripts/video-info.mjs merge` 可将已核对的本地结果合入快照，之后重新构建和测试。不要按作品编号估算发布时间。
