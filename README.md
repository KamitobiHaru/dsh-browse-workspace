# dsh-browse-workspace

让通过 SSH 端口转发访问 DSH Web GUI 时，「新建工作区」使用 DSH 自带的**网页目录选择器**，而不是在运行 DSH 的机器上弹出 GNOME/zenity 目录窗口。

## 为什么需要它

`@deepseek-ai/dsh-host-directory-picker-auto` 在 Host 激活时**只采样一次**：只看「连接服务是否信任非 loopback 主机、监听地址、SSH 启动痕迹、显示环境、是否有 zenity/kdialog」。`ssh -L 3080:127.0.0.1:3080` 的请求来自 loopback，Host 进程也没有继承 SSH 环境，所以即使你是在远端浏览器里操作，它仍判定为 `native`，在无人值守的机器上开目录窗口。

## 它做什么

这个插件**不改连接配置**：

- 不碰 `trustedHosts`，不使用 `picker.invalid` 之类的占位权威。
- 在共享的 Connection 服务对象上，临时把只读字段 `allowsRemoteAuthorities` 读成 `true`。这个字段全仓库只有目录选择器解析函数读它；真正的 Host/Origin 请求信任判定仍使用原来的 `trustedHosts`。
- 让自动选择器那一行重新采样。于是 Host 挂载内置网页目录浏览器，并向页面广播 `__DSH_DIRECTORY_PICKER_BACKEND__ = { kind: 'browse' }`。
- 停用 bundle 时恢复原来的字段描述符，再让自动选择器重新采样回它自己的结论。

因此切换这个 bundle 不会重建 RPC/SSE 连接服务，已打开的浏览器页面不会掉线。代价是：**后端判定和页面界面都是启动时确定的**，切换后需要刷新一次页面；旧页面在切换后继续点「新建工作区」会报「needs the native capability / serves browse」这类能力不匹配错误，刷新即可。

## 安装与开关

```sh
dsh plugin --profile web add /home/kamitobi/harness-plugin-dev/dsh-browse-workspace
```

或在 Web 的 **Plugins → Add plugin** 选择该目录。安装后在 Plugins 页找到 **dsh-browse-workspace**：

- **启用**：远程页面点「新建工作区」打开 DSH 内置网页目录浏览器。
- **停用**：恢复原来的 GNOME/native 判定。
- 每次切换后**刷新已打开的页面**。开关粒度是 bundle（Plugins 页的 bundle 开关），不是单独一行。

`locale/zh.json` / `locale/en.json` 提供中英文标题与说明；图标为原创 SVG。

## 验证

```sh
npm test                 # 假 Loader/Connection：影子、重启、恢复、边界情况
node --check index.js    # 语法
node scripts/check.mjs   # DSH 版本与所依赖源码指纹
```

页面验证：插件启用并刷新后，点「新建工作区」应出现内置目录浏览器，能列目录和建文件夹；Host 不应报 `directory-picker/unavailable`。切换 bundle 时页面连接保持，刷新后分别验证 browse 与 native。

## 限制与已知情况

- 已打开页面必须刷新才能看到新的后端广播；这是官方设计，不是本插件的 bug。
- 依赖 DSH 内部的 Loader 行遍历和 `fiber.restart()`；升级后先跑 `node scripts/check.mjs`。若这些内部 API 缺失，插件会明确记警告并保持原行为，不会静默做错事。`engines.dsh` 为 `^0.3.0-rc.2`。
- 不修改 DSH 安装目录、Wayland、显示环境变量或系统命令；停用即恢复。
- **不解决 PDF 显示报错。** 那个错误来自打包的 PDF.js 6.3.289 调用 `Map.prototype.getOrInsertComputed` 等很新的 JS 内置方法，失败发生在浏览器（包括独立的 Worker 线程），和 SSH 转发无关。真正修复是升级远端浏览器到 Chrome/Edge ≥145（稳妥 ≥147）、Firefox ≥144/137 或 Safari ≥26.2；主线程 polyfill 插件覆盖不到 Worker，因此本 bundle 不尝试这件事。

## 许可

MIT，见 [LICENSE](LICENSE)。
