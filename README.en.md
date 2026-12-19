[简体中文](README.md) · [Source ZIP](https://github.com/HodgeVoch-Lab/pdf-kuoye/archive/refs/heads/main.zip) · [Development guide in Chinese](docs/development.md) · [Report an issue](https://github.com/HodgeVoch-Lab/pdf-kuoye/issues)

# PDF Kuoye · Add margins to PDFs for handwritten notes

Make space beside a textbook, under an exam question or around lecture slides. This Windows desktop app expands the page locally. Open the resulting PDF in Goodnotes or another PDF annotation app to write on it.

![Before and after adding a grid margin on the right, keeping the original content at its original size](docs/images/compare.png)

[Original worksheet](docs/examples/original.pdf) · [Expanded worksheet](docs/examples/signals.pdf) · [Download the expanded PDF](https://raw.githubusercontent.com/HodgeVoch-Lab/pdf-kuoye/main/docs/examples/signals.pdf)

## Run on Windows

Install Node.js and npm. Extract the source ZIP and run these commands in the directory containing `package.json`.

```powershell
npm ci
npm start
```

Choose a PDF, select a direction and pick a solid, grid, dotted or ruled background. Click **生成扩页 PDF** to generate a preview, then **保存扩页后的 PDF** to save a copy. The interface is in Chinese.

To reproduce the example, choose **仅右侧** (right only), enter **0.75** and choose **网格** (grid) with 5 mm spacing. The new margin is 75% of the original page width. Top and bottom margins use the original height. When expanding both sides, each side gets the specified amount.

## Batch processing

Put PDFs in an `input` folder in the project directory. Run this command to add the same right-hand grid margin to each file.

```powershell
npm run batch -- ".\input" ".\output" right 0.75 grid
```

The script reads the top level of `input` and writes separate copies to `output`. Existing nonempty output files with matching names are skipped by default. Use a fresh output directory to try other settings.

## File handling

The Windows desktop app accepts up to 1.5 GB and 2,000 pages per PDF, subject to available memory. It preserves existing text and graphics without rasterizing the whole page. Scans remain images. Bookmarks, internal links and common page rotations are supported.

[MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)

Reading research papers in English and Chinese? [PaperLens](https://github.com/HodgeVoch-Lab/-PaperLens/blob/main/README.en.md) provides bilingual reading, margin notes and Zotero import under a noncommercial license.
