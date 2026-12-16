# PDF 扩页神器

给 PDF 每页的左、右、上、下添加可书写的空白区域。原页面文字和图像保持矢量内容，空白区域支持纯色、网格、点阵和横线。

## 功能

- 六种扩页方向，支持自定义扩展倍数、底色、图案颜色与间距
- 预览原页面和扩页结果，按滚动位置加载缩略图
- 保留书签、页内链接及常见页面旋转
- Windows 桌面版支持最大 1.5 GB 的本地 PDF，最多 2000 页
- 所有文件在本机处理

## 运行

需要 Node.js 和 npm。在项目根目录运行：

```powershell
npm ci
npm start
```

选择本地 PDF，调整左侧设置，点击“生成扩页 PDF”。生成完成后，点击左侧的“保存扩页后的 PDF”选择保存位置。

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
```

修改 `expandCore.js` 后，`verify-new-core.js` 的四种旋转与六种扩页方向应全部通过，共 24 组像素对比。`verify-repair-core.js` 检查裁剪框、注释、跳转、书签和图案。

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

项目代码按 [MIT 许可证](LICENSE)发布。第三方组件和字体的许可见 [第三方许可说明](THIRD_PARTY_NOTICES.md)。
