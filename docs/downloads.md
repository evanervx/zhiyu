# 下载与升级

[知屿首页](../README.md) · [使用指南](guide.md) · [电视启动排障](guide.md#电视卡在启动页) · [开发与版本记录](development.md)

**看你用哪台设备选包。** 触屏学习机选手机和平板版，拿遥控器操作的电视或盒子选电视版。Windows 电脑使用独立的便携包。

| 设备 | 直接下载 | 大小 | 使用条件 |
| --- | --- | ---: | --- |
| 手机、平板、触屏学习机 | [Android 0.3.18](https://github.com/evanervx/zhiyu/releases/download/v0.3.18/Zhiyu-Android-0.3.18.apk) | 125.7 MiB | 安卓 7.0 起，系统 WebView 可用 |
| 电视、电视盒子 | [Android TV 0.3.18](https://github.com/evanervx/zhiyu/releases/download/v0.3.18/Zhiyu-TV-0.3.18.apk) | 123.0 MiB | 安卓 7.0 起，系统 WebView 可用，下载时需可写 U 盘 |
| 64 位 Windows 电脑 | [Windows x64 0.3.18](https://github.com/evanervx/zhiyu/releases/download/v0.3.18/Zhiyu-Windows-x64-0.3.18.zip) | 266.8 MiB | 将 ZIP 完整解压到新文件夹 |

在 GitHub 的 Releases 页面手动下载时，请展开 **Assets**。安卓选 `.apk`，Windows 选以 `Zhiyu-Windows-x64` 开头的 `.zip`。标有 **Source code** 的压缩包供开发者使用。

## 安卓手机和平板

1. 用系统安装器打开 `Zhiyu-Android-0.3.18.apk`。如果系统询问安装来源，仅在核对文件和来源后按系统提示操作。
2. 在「找片」里选主题，进入栏目点「立即播放」。想在路上看，提前点「下载到本机」，等到状态变成「已下载」。
3. 想用大屏播放，在播放器右上角选投屏。支持 DLNA 媒体接收或 Google Cast 的电视可直接尝试。[查看投屏步骤](guide.md#投屏到电视)

<details>
<summary>查看手机竖屏首页</summary>

<img src="images/mobile.jpg" alt="知屿手机版首页，包含立即播放、查看选集和家庭精选" width="360">

</details>

## 安卓电视与盒子

1. 在允许安装安卓应用的设备上打开 `Zhiyu-TV-0.3.18.apk`。可用 U 盘转移安装文件。
2. 用方向键选栏目，按确定进入选集。**直接联网观看无需插盘**。需要离线保存时，到「下载 → 选择 U 盘」指定文件夹。
3. 在 B 站原网页里，选「返回」右侧的「全屏」。按遥控器上键调出知屿工具栏，左右选上一集或下一集，按确定播放。按下键收起工具栏。
4. 希望孩子在平板选片时，可打开「接收投屏」。只用电视看时，无需手机配对。

![知屿电视首页和遥控器选片布局](images/tv-home.jpg)

如果电视一直停在「正在打开家庭片库」，请先升级到上方的电视版。遇到 W01 至 W06，请看[对应编号的处理办法](guide.md#电视卡在启动页)。系统版本符合最低要求时，仍需确认厂商提供的网页组件和视频解码器可用。

## Windows 电脑

完整解压 `Zhiyu-Windows-x64-0.3.18.zip`，打开 `知屿-Windows-x64` 文件夹，双击 **知屿.exe**。请保留同目录里的资源和运行库。

在 B 站原网页里，点知屿顶部的「全屏」即可收起工具栏和弹幕输入栏。要切集，把鼠标移到屏幕最上沿。按 Esc 回到原网页。[查看全屏和切集说明](guide.md#全屏与切集)

抖音登录窗口依赖 .NET Framework 4.8 和 [Microsoft Edge WebView2 运行时](https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/)。这个版本没有安卓端的投屏入口。

Windows 便携包未做商业代码签名。如果系统提示未知发布者，请先核对项目来源和校验值，有疑问时暂停安装。

## 怎样保留已有记录

- **安卓**　先暂停下载并退出，用相同类型的新版 APK 覆盖安装。保留原应用及数据。安装器若提示签名冲突，请先核实旧版来源和所选安装包，避免直接卸载导致应用数据丢失。
- **电视**　沿用原 U 盘和目录。如系统要求重新授权，选择原来的文件夹。
- **Windows**　退出旧版，将新版完整解压到新文件夹，在同一台电脑的同一用户下运行。请勿清除个人应用数据目录。

## 核对下载文件

[下载 0.3.18 三个安装包的 SHA-256 校验清单](https://github.com/evanervx/zhiyu/releases/download/v0.3.18/SHA256SUMS.txt)

在下载目录打开 PowerShell，把下面命令中的文件名换成自己下载的文件。将输出与对应文件的 SHA-256 逐位核对，大小写不影响结果。若不一致，请勿运行。

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\Zhiyu-Android-0.3.18.apk
```

<details>
<summary>展开三个文件的完整 SHA-256 和安卓包名</summary>

**安卓手机和平板**　`cn.zhiyu.family` · 版本码 20

```text
dc7daf69b755184c7e62aaddd7d031a56b0e5104743bcc3088e2b51c082cbc1c
```

**安卓电视**　`cn.zhiyu.family.tv` · 版本码 20

```text
7cb040d02e6e20c46e7c578cb53cfa825afc1b3deac9cb05412e4c1e69cc9e22
```

**Windows x64**　以下载的 ZIP 文件计算

```text
0fd7f3cc9375b818d0ec2ae0ca5f7142b20c4fcf9b452ddb2683d799c7a37586
```

</details>

[0.3.18 更新说明](https://github.com/evanervx/zhiyu/releases/tag/v0.3.18) · [全部版本](https://github.com/evanervx/zhiyu/releases) · [反馈问题](https://github.com/evanervx/zhiyu/issues/new/choose)
