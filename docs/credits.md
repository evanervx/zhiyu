# 知屿的内容与素材从哪里来

[回到首页](../README.md) · [完整栏目表](channels.md) · [使用指南](guide.md)

## 一份家庭片单

知屿的选片思路受到老刘「通识 5.0」分享的启发。看一段视频，找一本相关的书，再顺着孩子的问题去查证。[亲子共看指南](family.md)把这个想法写成了七个家庭可以试试的小活动。

知屿独立开发。提及某位作者、节目或平台是为了说明内容来源，不代表对方参与开发、推荐本应用或与本项目有合作关系。

## 节目和图片

- 节目来自相应的 B 站、抖音和央视网页面。仓库和安装包内置节目索引和部分图片，不含节目视频文件。能否播放或下载由平台、当前权限和设备支持情况共同决定。
- [栏目和建议年龄](../src/channels.json)用于家庭选片。年龄标签由片单整理者提供。平台内容会变化，请家长自行预览。
- 栏目图片、视频封面、作者头像及相应名称的权利归各自权利人。[栏目图片来源](../src/artwork.json)记录了识别用图的出处，节目条目可从[栏目表](channels.md)追溯到相应的目录。
- 首页横幅使用知屿标志和应用画面。文档配图来自应用界面和测试环境，部分设备状态为演示数据。屏幕尺寸、片库更新和个人设置会影响实际显示。

如发现归属错误、同名误配或有移除请求，请在[栏目反馈](https://github.com/evanervx/zhiyu/issues/new?template=channel.yml)中写明栏目、公开原始页面和所需调整。公开讨论区请勿上传身份证件、授权合同、私人联系方式或账号材料。

## 七张主题摄影

感谢以下摄影师。点击作品名可查看原图页面，项目内还保留了[图片对照表](../public/photography.json)和 [Unsplash 许可页面](https://unsplash.com/license)的引用。

| 主题 | 作品 | 摄影师 |
| --- | --- | --- |
| 历史故事 | [晨光中的长城](https://unsplash.com/photos/great-wall-of-china-at-sunrise-with-rolling-hills-yke8EMYRius) | Sammy Wong |
| 自然科学 | [浮出海面的座头鲸](https://unsplash.com/photos/humpback-whale-surfacing-in-ocean-qTeFxqIqJT0) | Alan Emery |
| 地理宇宙 | [河谷日出](https://unsplash.com/photos/golden-mountain-peaks-illuminated-by-sunrise-over-a-wide-river-4yIM0kbg5gs) | Zhiyuan Sun |
| 人文艺术 | [红灯笼下的街道](https://unsplash.com/photos/sunlight-streams-through-red-lanterns-hanging-over-a-street-vCHItrd6QDE) | Benjamin Chambon |
| 趣味百科 | [草丛中的橘猫](https://unsplash.com/photos/ginger-cat-in-grassy-field-i90yEY1dDHA) | Heng Chiu |
| 社会经济 | [上海夜景](https://unsplash.com/photos/shanghai-skyline-shines-bright-at-night-9Z5peEh0S-A) | Steven Lynn |
| 人工智能 | [机械手](https://unsplash.com/photos/closeup-photo-of-white-robot-arm-jIBMSMs4_kA) | Franck V. |

## 代码与第三方组件

本仓库公开源码供查阅，目前没有为自有代码指定开源许可证。第三方代码、摄影、节目和图片各自适用其原有许可或授权条件。请勿将片单或软件的公开下载视为节目再分发许可。

| 部分 | 组件与说明 |
| --- | --- |
| 共用界面 | React、React DOM、Scheduler、Lucide React、hls.js。版本见 [npm 锁文件](../package-lock.json)，构建时把对应许可写入 `dist/ui/NOTICE.txt` |
| 安卓 | Kotlin、AndroidX Media3、WebKit、DocumentFile、OkHttp 等。见 [Gradle 配置](../android/app/build.gradle)和 [Apache 2.0 许可文本](../public/apache-2.0.txt)。移动版还使用 Google Play 服务中的 Cast 组件 |
| Windows | Electron、Chromium 的许可和声明随程序提供。抖音登录窗口还使用系统的 Microsoft Edge WebView2。构建说明见[开发文档](development.md) |

[查看生成第三方声明的脚本](../scripts/build.mjs)
