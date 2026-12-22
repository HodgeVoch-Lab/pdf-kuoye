# PDF 扩页神器开发指南

[返回首页](../README.md)

先在项目根目录执行 `npm ci` 安装依赖，使用 `npm start` 启动开发版。

## Windows 打包

```powershell
$env:CODEBUDDY_SAFE_DELETE_ENABLED = '0'
npm run dist
```

便携版生成在 `release/PDF扩页神器.exe`。开发时运行的是项目源码。桌面快捷方式需要指向实际使用的新版 EXE。

## 验证

```powershell
npm ci --prefix test
node test/verify-new-core.js
node test/verify-repair-core.js
node test/verify-pdf-compatibility.js
```

修改 `expandCore.js` 后，`verify-new-core.js` 的四种旋转与六种扩页方向应全部通过，共 24 组像素对比。`verify-repair-core.js` 检查裁剪框、注释、跳转、书签和图案。`verify-pdf-compatibility.js` 构造增量更新和同号不同版本的 PDF，分别检查普通和大文件写出路径；该测试需要 Python 环境安装 `pikepdf` 与 `pymupdf`。

桌面流程使用 Electron 运行：

```powershell
.\node_modules\.bin\electron.cmd test/verify-repair-app.js
```

大文件流程可将测试脚本换为 `test/verify-large-pdf.js`。它会在 `test/out/` 生成超过 1 GB 的临时 PDF，需要预留足够磁盘空间。

## 项目结构

- `expandCore.js` 扩页算法
- `app.js` 和 `index.html` 界面
- `main.js`、`preload.js`、`large-pdf.js` 桌面应用与文件访问
- `expand-worker.js`、`expand-file.js` 后台扩页
- `batch-expand.js` 命令行批量处理
- `lib/` 随项目分发的 PDF.js、pdf-lib、字体和字符映射资源

项目代码按 [MIT 许可证](../LICENSE)发布。第三方组件和字体的许可见 [第三方许可说明](../THIRD_PARTY_NOTICES.md)。
