"""Strictly validate a source PDF and both expansion paths."""
import hashlib
import sys

import pikepdf
import pymupdf


def image_hashes(document, page):
    return sorted(
        hashlib.sha256(document.extract_image(item[0])["image"]).hexdigest()
        for item in page.get_images(full=True)
    )


def check(source_path, output_path):
    with pikepdf.open(output_path, attempt_recovery=False) as pdf:
        assert pdf.Root.Type == pikepdf.Name.Catalog
        assert not pdf.check_pdf_syntax(), "PDF syntax warnings"
        assert not pdf.get_warnings(), "PDF parser warnings"
    source = pymupdf.open(source_path)
    output = pymupdf.open(output_path)
    assert not output.is_repaired, "reader repaired the output"
    assert len(output) == len(source)
    for index in range(len(source)):
        original = source[index]
        expanded = output[index]
        assert abs(expanded.rect.width - 2 * original.rect.width) < 0.02
        assert abs(expanded.rect.height - original.rect.height) < 0.02
        assert expanded.get_text() == original.get_text(), f"text changed on page {index + 1}"
        assert image_hashes(output, expanded) == image_hashes(source, original)
        if index in {0, len(source) // 2, len(source) - 1}:
            old_pix = original.get_pixmap(alpha=False)
            new_pix = expanded.get_pixmap(alpha=False)
            row_bytes = old_pix.width * old_pix.n
            for row in range(old_pix.height):
                old_start = row * old_pix.stride
                new_start = row * new_pix.stride
                assert old_pix.samples[old_start:old_start + row_bytes] == new_pix.samples[new_start:new_start + row_bytes], f"rendered pixels changed on page {index + 1}"
    output.close()
    source.close()


if __name__ == "__main__":
    source_path, *output_paths = sys.argv[1:]
    with pikepdf.open(source_path, attempt_recovery=False) as pdf:
        assert not pdf.check_pdf_syntax(), "input syntax warnings"
    for output_path in output_paths:
        check(source_path, output_path)
    print(f"strict parsing, no repair, pages, boxes, text, images, pixels: {len(output_paths)} outputs passed")
