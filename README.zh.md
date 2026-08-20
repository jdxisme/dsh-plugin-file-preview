# dsh-plugin-file-preview

一个 [DeepSeek Harness](https://github.com/anywhere-labs/deepseek-harness) 插件：在**右侧详情栏**列出 agent 创建/修改的产出文件，并支持内嵌预览（图片、PDF、文本/代码、HTML、Excel 表格）。

## 功能

- 📂 **右侧文件列表**：展示当前会话的产出文件（含历史会话，读取内置 `deliverables` 的 location data）。
- 🖼️ **内嵌预览**：点击文件即可预览——
  - 图片（`png/jpg/jpeg/gif/webp/svg/...`）
  - PDF（blob URL + iframe）
  - 文本/代码
  - HTML（沙箱 iframe）
  - Excel（`xlsx/xls` 用 `read-excel-file` 解析为 HTML 表格）
- 📁 **在文件夹中显示**：在 Finder/资源管理器/文件管理器中打开文件所在文件夹。
- 🧹 **幽灵文件过滤**：工具记录了路径但磁盘上已不存在的文件自动隐藏（相对路径与目录扫描结果交叉校验）。
- 🔒 **路径安全**：Node 端只允许读取会话工作目录内（相对路径）或用户主目录内（绝对路径）的文件，拒绝路径穿越。

## 安装

### 通过插件网关（DSH Desktop）

~~~sh
dsh-plugin add dsh-plugin-file-preview
~~~

### 手动安装

在 profile 的 package.json 中添加：

~~~json
{
  "dependencies": { "dsh-plugin-file-preview": "^1.0.0" },
  "dsh": { "profile": { "bundles": ["...", "dsh-plugin-file-preview"] } }
}
~~~

然后重启 DSH Desktop。输入框工具区会出现 **📂 文件** 按钮，点击打开右侧产出文件面板。

## 工作原理

- **Client**（`lib/client.js`）注册到 `details` slot（布局右侧栏），从会话 timeline 的 location data 读取产出文件路径，并扫描会话工作目录补充。
- **Node**（`lib/index.js`）在 `webServer` 服务上注册三个路由：
  - `/dsh-file-preview/list` — 扫描工作目录（最近文件，排除噪音目录）。
  - `/dsh-file-preview/read` — 按 MIME 类型流式返回文件内容；`.xlsx`/`.xls` 解析为 HTML 表格。
  - `/dsh-file-preview/reveal` — 在系统文件管理器中打开文件所在文件夹。

## 安全说明

- 相对路径基于会话工作目录解析，且必须位于其内部。
- 绝对路径仅允许在用户主目录内。
- 拒绝 `..` 穿越、Windows 盘符、以及相对模式下以 `/` 开头的路径。

## 开发

~~~sh
git clone https://github.com/<your-github-name>/dsh-plugin-file-preview
cd dsh-plugin-file-preview
node --check lib/index.js && node --check lib/client.js
~~~

本地试用：把包链接进你的 profile 并加入 `dsh.profile.bundles`。

## License

MIT
