![PDF 扩页神器，给 PDF 讲义添加可手写的网格笔记区](docs/images/cover.png)

[**English**](README.en.md) · [查看扩页样张](docs/examples/signals.pdf) · [快速开始](#快速开始) · [下载源码 ZIP](https://github.com/HodgeVoch-Lab/pdf-kuoye/archive/refs/heads/main.zip) · [反馈问题](https://github.com/HodgeVoch-Lab/pdf-kuoye/issues)

# PDF 扩页神器 · 给 PDF 加留白

讲义上没有地方写推导？给每页右侧加一栏方格，或在试题下方留出答题区。保存为新的 PDF 后，就能在 Goodnotes 等笔记应用里边看边写。

**Windows 桌面版 · 本机处理 · 支持批量扩页 · [MIT 许可](LICENSE)**

## 先看扩页效果

![同一页讲义扩页前后对比，原文保持原尺寸，右侧新增网格区](docs/images/compare.png)

[打开原始讲义](docs/examples/original.pdf) · [打开扩页成品](docs/examples/signals.pdf) · [直接下载成品 PDF](https://raw.githubusercontent.com/HodgeVoch-Lab/pdf-kuoye/main/docs/examples/signals.pdf)

上图来自同一份讲义。选择「仅右侧」，倍数填 `0.75`，底纹选「网格」，间距设为 5 毫米。新增区域的宽度是原页宽度的 75%，原有文字仍可选中。

## 快速开始

准备 Node.js 和 npm，下载并解压上方的源码 ZIP。在包含 `package.json` 的目录打开 PowerShell。

```powershell
npm ci
npm start
```

1. 选择本地 PDF，或用上面的原始讲义试一试。
2. 选好方向、倍数和底纹，点击「生成扩页 PDF」，检查预览。
3. 点击「保存扩页后的 PDF」，选择新文件名，保留原件。

| 想怎么写 | 推荐方向 | 推荐倍数 | 推荐底纹 |
| --- | --- | --- | --- |
| 边读教材边写推导 | 仅右侧 | 0.75 | 网格 |
| 在题目下方写解题过程 | 仅下方 | 0.5 | 横线 |
| 给论文两边加简短批注 | 左右扩 | 每侧 0.25 | 点阵 |
| 给课件上下留出画图空间 | 上下扩 | 每侧 0.5 | 纯色 |

左右扩展按原页宽度计算，上下扩展按原页高度计算。选择双侧时，倍数分别作用于每一侧。底色、图案颜色与间距均可调整。

## 批量处理整套讲义

在项目目录新建 `input` 文件夹，放入待处理的 PDF，运行下面的命令就能复现样张设置。

```powershell
npm run batch -- ".\input" ".\output" right 0.75 grid
```

`input` 是源目录，`output` 是独立的输出目录。`right` 表示仅向右扩，`0.75` 表示增加原宽度的 75%，`grid` 表示网格。脚本只处理源目录第一层的 PDF，默认跳过输出目录中已有的同名非空文件。更换设置后请换一个输出目录。

## 文件与兼容性

- Windows 桌面版单份 PDF 上限为 **1.5 GB、2000 页**。实际处理能力也受可用内存和文档结构影响。
- 工具扩展页面边界，保留原有文字、图片和矢量图形，支持书签、页内链接及常见页面旋转。扫描件仍为扫描件，扩页不会识别文字。
- 文件在本机处理。用笔书写和批注请在支持这些操作的 PDF 阅读器或笔记应用中完成。

[Windows 打包、测试与项目结构](docs/development.md) · [MIT 许可证](LICENSE) · [第三方许可说明](THIRD_PARTY_NOTICES.md)

**读英文论文时需要中英对照？** [PaperLens](https://github.com/HodgeVoch-Lab/-PaperLens) 支持划词翻译、页边笔记和 Zotero 导入，采用非商业许可。
