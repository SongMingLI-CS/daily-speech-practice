# Windows 项目进度控件

独立的可选开发工具。只在当前用户打开控件时读取本机交付目录、测试状态和检查清单。使用系统自带的 .NET Framework 4.8、WPF 与本地 C# 编译器。没有项目运行时依赖、常驻后台服务、开机自启动或网络请求。它不会读取聊天、密钥、Git 配置或应用数据库，不会执行清单中的命令。

## 在独立目录试用

在 Windows x64、PowerShell 7 中，从此目录运行下列命令。请使用可信来源的源码。构建会写入目标目录内的 `项目进度.exe`，示例使用新建临时目录。

```powershell
$base = Join-Path $env:TEMP ('widget-' + [guid]::NewGuid().ToString('N'))
$target = Join-Path $base 'outputs/Widget'
& ./Build.ps1 -Target $target
Copy-Item -LiteralPath ./Example.json -Destination (Join-Path $target '进度清单.json')
& ./Verify.ps1 -OutputDirectory $target -Scratch $base
Start-Process -FilePath (Join-Path $target '项目进度.exe') -WorkingDirectory $target
```

`Verify.ps1` 在新的测试目录中建立一份副本，使用人工构造的文件与状态，检查配置边界、单实例、实时刷新、切换清单、失效撤回、错误恢复和折叠。需要交互桌面。验收完成后仅关闭它启动的测试进程，保留隔离测试目录便于复盘。单独运行 `项目进度.exe --check` 会检查清单结构，退出 0 表示可加载，缺证据仍可能存在。`--preview 输出目录` 会把四种基本视图、后续检查视图和数值摘要写入指定目录，使用新的空目录以免替换旧预览。

## 数据与约束

`进度清单.json` 在 EXE 同目录。保存为 UTF-8，版本为 1。`projects` 为本轮交付，可选的 `upcoming` 为后续验收，两个阶段单独计数。两个数组中项目编号必须互不重复。项目的 `folder` 只能指定输出根目录下的相对文件夹。`title` 为可选窗口标题后缀。清单详情参见 `Example.json`。只在本机填写实际项目数据。每个阶段最多 20 个项目，每项目 1 至 100 个检查项。

每个检查项只有一种来源。每项等权，显示完成项比例的整数部分，全部通过才显示 100%。未运行、进行中、已失败、缺少证据均不计作完成。耗时长短不影响权重。

| 来源 | 必要字段与行为 |
| --- | --- |
| 人工验收 | `status` 为 pending、running、failed、done 之一。完成时必须填写 `evidence`，记录验收依据，勿填敏感原文 |
| 交付文件 | `file` 为相对于 `outputs` 的路径，`sha256` 为批准版本的 64 位十六进制摘要。文件消失、内容更改会撤回完成状态。仅核对文档、图片、HTML、APK、ZIP、JSON、文本等允许类型，单文件上限 64 MiB |
| 测试记录 | `log` 指定与 `outputs` 同级的 `work/dev` 中一个 `run-名称.log`。程序仅匹配去除首尾空格后的整行，必填 `finish`，可选 `begin` 和 `fail`，失败优先。每次运行启用新文件或截断旧日志。20 分钟没有新记录的运行中状态标作缺证据。使用无凭据的状态日志，大小上限 256 KiB |

例如，先用示例启动，再在同一个 PowerShell 窗口执行以下命令，控件将从 1/3 更新到 2/3。

```powershell
& ./Update-Step.ps1 -Directory $target -Project demo -Step qa -Status done -Evidence '隔离样例已验证'
```

更新脚本仅修改已有人工项，串行写入并在同目录原子替换清单，不会将缺失的文件或失败的日志强行改为完成。新增项目或检查项可编辑 JSON。配置损坏时隐藏旧结果，修复后自动恢复。每两秒检查一次，文件会按大小和修改时间复用校验结果。F5 强制重新计算，正式发布仍需独立校验。移动该目录前请一并保留相对路径所指的证据。

## 快捷操作

拖动标题移动，双击标题或 Ctrl+M 切换精简视图。Ctrl+P 置顶或取消置顶。展开项目可逐条核对，鼠标悬停查看依据，Esc 折叠。窗口位置与显示偏好保存在同目录的 `窗口.ini`。关闭后无后台轮询，再次打开可恢复显示。若窗口被最小化，再次运行同一路径的 EXE 可唤回。
