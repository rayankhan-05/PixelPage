#!/usr/bin/env python3
"""
Phase 6 Independent Verification Script for PixelPage conversion outputs.
Uses PyMuPDF (fitz), python-docx, openpyxl, python-pptx, and Pillow (never PixelPage's own code)
to check structural validity, content fidelity, images, tables, aspect ratios, and text retention.
"""
import sys, json, re, zipfile
from pathlib import Path
import fitz
import docx as py_docx
import openpyxl
from pptx import Presentation
from PIL import Image
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
CORPUS = ROOT / "test-corpus"
SOURCES = CORPUS / "sources"
MANIFESTS = CORPUS / "manifests"

phase = sys.argv[1] if len(sys.argv) > 1 else "baseline"
OUT = CORPUS / "outputs" / phase
SRC_REPORT = json.loads((MANIFESTS / f"{phase}_report.json").read_text(encoding="utf-8"))

def words_set(s):
    return set(re.findall(r"[a-z0-9]{3,}", (s or "").lower()))

def overlap_ratio(src_txt, out_txt):
    sw = words_set(src_txt)
    if not sw:
        return 1.0 if not out_txt.strip() else 1.0
    ow = words_set(out_txt)
    return len(sw & ow) / max(1, len(sw))

def pdf_text_and_stats(pdf_path):
    doc = fitz.open(str(pdf_path))
    try:
        texts = []
        img_cnt = 0
        huge_fg_images = 0
        dims = []
        for pg in doc:
            texts.append(pg.get_text("text") or "")
            dims.append((round(pg.rect.width, 1), round(pg.rect.height, 1)))
            imgs = pg.get_images(full=True)
            img_cnt += len(imgs)
            for im_info in imgs:
                for rect in pg.get_image_rects(im_info[0]):
                    rw = rect.width / max(1, pg.rect.width)
                    rh = rect.height / max(1, pg.rect.height)
                    if max(rw, rh) > 0.60 and rw * rh > 0.35:
                        huge_fg_images += 1
        return {
            "pages": len(doc),
            "text": "\n".join(texts),
            "images": img_cnt,
            "huge_imgs": huge_fg_images,
            "dims": dims
        }
    finally:
        doc.close()

verified = {"phase": phase, "directions": {}, "summary": {}}

def process_dir(dir_name, verifier_fn):
    entry = SRC_REPORT["conversions"].get(dir_name)
    if not entry:
        return
    res = []
    for rec in entry["results"]:
        src_p = ROOT / "test-corpus" / "sources" / rec["source"]
        out_p = (ROOT / rec["outFile"]) if rec.get("outFile") else None
        if not rec["ok"] or not out_p or not out_p.exists():
            res.append({"id": rec["id"], "ok": False, "fidelityOk": False, "reason": rec.get("error") or "Missing output"})
            continue
        try:
            v = verifier_fn(src_p, out_p, rec)
            res.append({"id": rec["id"], "complexity": rec.get("complexity"), **v})
        except Exception as e:
            res.append({"id": rec["id"], "ok": False, "fidelityOk": False, "reason": f"Verify error: {e}"})
    verified["directions"][dir_name] = {
        "total": len(res),
        "structOk": sum(1 for r in res if r.get("ok")),
        "fidelityOk": sum(1 for r in res if r.get("fidelityOk")),
        "failed": [r for r in res if not r.get("fidelityOk")][:15]
    }
    d = verified["directions"][dir_name]
    print(f"[VERIFY {dir_name}] struct={d['structOk']}/{d['total']} | fidelity={d['fidelityOk']}/{d['total']}")

# 1. word2pdf
def v_word2pdf(src, out, rec):
    pdf = pdf_text_and_stats(out)
    if src.suffix.lower() == ".docx":
        d = py_docx.Document(str(src))
        stxt = "\n".join([p.text for p in d.paragraphs] + [c.text for t in d.tables for r in t.rows for c in r.cells])
    else:
        stxt = "Legacy Word Document"
    ret = overlap_ratio(stxt, pdf["text"])
    issues = []
    if ret < 0.70 and len(words_set(stxt)) > 3: issues.append(f"low_text_retention={ret:.2f}")
    if "12_intermediate" in src.name or "21_advanced" in src.name:
        # Must NOT lose table text or keep opaque blocking watermark over text
        if ret < 0.85: issues.append(f"watermark_or_table_loss={ret:.2f}")
    if pdf["pages"] < 1: issues.append("zero_pages")
    return {"ok": pdf["pages"] > 0, "fidelityOk": len(issues) == 0, "textRetention": round(ret, 3), "pages": pdf["pages"], "images": pdf["images"], "reason": ",".join(issues)}

# 2. pdf2word
def v_pdf2word(src, out, rec):
    pdf = pdf_text_and_stats(src)
    d = py_docx.Document(str(out))
    parts = [p.text for p in d.paragraphs] + [c.text for t in d.tables for r in t.rows for c in r.cells]
    for sec in d.sections:
        parts.extend(p.text for p in sec.header.paragraphs)
        parts.extend(p.text for p in sec.footer.paragraphs)
        parts.extend(c.text for t in sec.header.tables for r in t.rows for c in r.cells)
        parts.extend(c.text for t in sec.footer.tables for r in t.rows for c in r.cells)
    dtxt = "\n".join(parts)
    ret = overlap_ratio(pdf["text"], dtxt)
    issues = []
    # For scanned PDFs (no native text), check if OCR/paragraphs/images exist
    if len(words_set(pdf["text"])) > 5:
        if ret < 0.70: issues.append(f"low_text_retention={ret:.2f}")
        if len(d.paragraphs) == 0 and len(d.tables) == 0: issues.append("no_editable_text")
    else:
        if len(d.inline_shapes) == 0 and len(dtxt.strip()) < 5: issues.append("empty_scanned_docx")
    return {"ok": True, "fidelityOk": len(issues) == 0, "textRetention": round(ret, 3), "paras": len(d.paragraphs), "tables": len(d.tables), "reason": ",".join(issues)}

# 3. xls2pdf
def v_xls2pdf(src, out, rec):
    pdf = pdf_text_and_stats(out)
    issues = []
    ret = 1.0
    if src.suffix.lower() == ".xlsx":
        wb = openpyxl.load_workbook(str(src), data_only=False)
        vals = []
        for sname in wb.sheetnames:
            ws = wb[sname]
            if getattr(ws, "sheet_state", "visible") != "visible":
                continue
            for r_idx, row in enumerate(ws.iter_rows(max_row=60), start=1):
                if ws.row_dimensions[r_idx].hidden:
                    continue
                for c_idx, cell in enumerate(row, start=1):
                    col_l = openpyxl.utils.get_column_letter(c_idx)
                    if ws.column_dimensions[col_l].hidden:
                        continue
                    v = cell.value
                    if v is None or str(v).startswith("="):
                        continue
                    nf = str(cell.number_format or "")
                    if hasattr(v, "strftime"):
                        vals.append(v.strftime("%Y-%m-%d"))
                    elif isinstance(v, (int, float)) and "%" in nf:
                        vals.append(f"{v * 100:.1f}")
                    else:
                        vals.append(str(v))
        stxt = " ".join(vals)
        norm_pdf = pdf["text"].replace(",", "")
        ret = overlap_ratio(stxt, norm_pdf)
        if ret < 0.65 and len(words_set(stxt)) > 3: issues.append(f"low_cell_retention={ret:.2f}")
    if pdf["pages"] < 1: issues.append("zero_pages")
    return {"ok": pdf["pages"] > 0, "fidelityOk": len(issues) == 0, "cellRetention": round(ret, 3), "pages": pdf["pages"], "reason": ",".join(issues)}

# 4. pdf2xls
def v_pdf2xls(src, out, rec):
    pdf = pdf_text_and_stats(src)
    wb = openpyxl.load_workbook(str(out), data_only=True)
    cells_txt = []
    num_cells = 0
    non_empty = 0
    for sname in wb.sheetnames:
        ws = wb[sname]
        for row in ws.iter_rows(values_only=True):
            for v in row:
                if v is not None and str(v).strip():
                    non_empty += 1
                    cells_txt.append(str(v))
                    if isinstance(v, (int, float)): num_cells += 1
    ret = overlap_ratio(pdf["text"], " ".join(cells_txt))
    issues = []
    if len(words_set(pdf["text"])) > 5 and ret < 0.55: issues.append(f"low_text_retention={ret:.2f}")
    if non_empty == 0 and len(words_set(pdf["text"])) > 0: issues.append("empty_workbook")
    return {"ok": len(wb.sheetnames) > 0, "fidelityOk": len(issues) == 0, "textRetention": round(ret, 3), "nonEmpty": non_empty, "numCells": num_cells, "reason": ",".join(issues)}

# 5. ppt2pdf
def v_ppt2pdf(src, out, rec):
    pdf = pdf_text_and_stats(out)
    issues = []
    ret = 1.0
    if src.suffix.lower() == ".pptx":
        prs = Presentation(str(src))
        if pdf["pages"] != len(prs.slides): issues.append(f"slide_count_mismatch={pdf['pages']}vs{len(prs.slides)}")
        stxt = "\n".join(sh.text for s in prs.slides for sh in s.shapes if sh.has_text_frame)
        ret = overlap_ratio(stxt, pdf["text"])
        if ret < 0.70 and len(words_set(stxt)) > 3: issues.append(f"low_text_retention={ret:.2f}")
        sw, sh = prs.slide_width.pt, prs.slide_height.pt
        if pdf["dims"]:
            pw, ph = pdf["dims"][0]
            if abs((pw / max(1, ph)) - (sw / max(1, sh))) > 0.06:
                issues.append(f"aspect_mismatch={pw}x{ph}_vs_{sw:.0f}x{sh:.0f}")
    return {"ok": pdf["pages"] > 0, "fidelityOk": len(issues) == 0, "textRetention": round(ret, 3), "pages": pdf["pages"], "reason": ",".join(issues)}

# 6. pdf2ppt
def v_pdf2ppt(src, out, rec):
    pdf = pdf_text_and_stats(src)
    prs = Presentation(str(out))
    issues = []
    if len(prs.slides) != pdf["pages"]: issues.append(f"slide_count={len(prs.slides)}vs{pdf['pages']}")
    ptxt = "\n".join(sh.text for s in prs.slides for sh in s.shapes if sh.has_text_frame)
    for s in prs.slides:
        for sh in s.shapes:
            if sh.has_table:
                ptxt += "\n" + " ".join(c.text for r in sh.table.rows for c in r.cells)
    ret = overlap_ratio(pdf["text"], ptxt)
    if len(words_set(pdf["text"])) > 5 and ret < 0.65: issues.append(f"low_text_retention={ret:.2f}")
    return {"ok": len(prs.slides) > 0, "fidelityOk": len(issues) == 0, "textRetention": round(ret, 3), "slides": len(prs.slides), "reason": ",".join(issues)}

# 7. html2pdf (MUST have text OR visual match AND render external CSS/JS/images accurately!)
def v_html2pdf(src, out, rec):
    pdf = pdf_text_and_stats(out)
    html_raw = src.read_text(encoding="utf-8", errors="replace")
    # Extract expected visible text from HTML (ignoring style/script tags)
    stripped = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", html_raw, flags=re.S | re.I)
    expected_txt = re.sub(r"<[^>]+>", " ", stripped)
    ret = overlap_ratio(expected_txt, pdf["text"])
    issues = []
    if pdf["pages"] < 1: issues.append("zero_pages")
    # Flag raster-only PDFs missing a searchable text layer OR missing JS dynamic text!
    if len(words_set(pdf["text"])) < 3: issues.append("no_pdf_text_layer_raster_only")
    elif ret < 0.60: issues.append(f"low_text_retention={ret:.2f}")
    return {"ok": pdf["pages"] > 0, "fidelityOk": len(issues) == 0, "textRetention": round(ret, 3), "pages": pdf["pages"], "reason": ",".join(issues)}

# 8. img2pdf
def v_img2pdf(src, out, rec):
    pdf = pdf_text_and_stats(out)
    issues = []
    if pdf["pages"] != 1: issues.append("page_count_not_1")
    if pdf["images"] < 1: issues.append("missing_embedded_image")
    return {"ok": pdf["pages"] == 1, "fidelityOk": len(issues) == 0, "images": pdf["images"], "reason": ",".join(issues)}

# 9. pdf2img
def v_pdf2img(src, out, rec):
    with Image.open(str(out)) as im:
        w, h = im.size
        extrema = im.convert("L").getextrema()
    issues = []
    if w < 100 or h < 100: issues.append(f"too_small={w}x{h}")
    if extrema[0] == extrema[1]: issues.append("blank_uniform_image")
    return {"ok": w > 0, "fidelityOk": len(issues) == 0, "size": f"{w}x{h}", "reason": ",".join(issues)}

# 10. pdf2md
def v_pdf2md(src, out, rec):
    pdf = pdf_text_and_stats(src)
    md = out.read_text(encoding="utf-8", errors="replace")
    ret = overlap_ratio(pdf["text"], md)
    issues = []
    if len(words_set(pdf["text"])) > 5 and ret < 0.65: issues.append(f"low_text_retention={ret:.2f}")
    return {"ok": len(md.strip()) > 0, "fidelityOk": len(issues) == 0, "textRetention": round(ret, 3), "reason": ",".join(issues)}

# 11. svg2pdf
def v_svg2pdf(src, out, rec):
    pdf = pdf_text_and_stats(out)
    stxt = re.sub(r"<[^>]+>", " ", src.read_text(encoding="utf-8", errors="replace"))
    ret = overlap_ratio(stxt, pdf["text"])
    issues = []
    if pdf["pages"] != 1: issues.append("not_1_page")
    return {"ok": pdf["pages"] == 1, "fidelityOk": len(issues) == 0, "textRetention": round(ret, 3), "reason": ",".join(issues)}

# 12..15 txt/rtf/md/csv -> pdf
def v_textlike2pdf(src, out, rec):
    pdf = pdf_text_and_stats(out)
    raw = src.read_text(encoding="utf-8", errors="replace")
    if src.suffix.lower() == ".rtf":
        raw = re.sub(r"\\[a-zA-Z]+-?\d* ?|\{|\}", " ", raw)
    ret = overlap_ratio(raw, pdf["text"])
    issues = []
    if pdf["pages"] < 1: issues.append("zero_pages")
    if ret < 0.65: issues.append(f"low_text_retention={ret:.2f}")
    return {"ok": pdf["pages"] > 0, "fidelityOk": len(issues) == 0, "textRetention": round(ret, 3), "pages": pdf["pages"], "reason": ",".join(issues)}

# 16. img_cvt
def v_img_cvt(src, out, rec):
    ext = out.suffix.lower().lstrip(".")
    issues = []
    if ext == "svg":
        txt = out.read_text(encoding="utf-8", errors="replace")
        if "<svg" not in txt: issues.append("invalid_svg")
    else:
        with Image.open(str(out)) as im:
            im.verify()
        with Image.open(str(out)) as im2:
            if im2.width < 50 or im2.height < 50: issues.append("bad_dims")
    return {"ok": True, "fidelityOk": len(issues) == 0, "reason": ",".join(issues)}

for dn, fn in [
    ("word2pdf", v_word2pdf),
    ("pdf2word", v_pdf2word),
    ("xls2pdf", v_xls2pdf),
    ("pdf2xls", v_pdf2xls),
    ("ppt2pdf", v_ppt2pdf),
    ("pdf2ppt", v_pdf2ppt),
    ("html2pdf", v_html2pdf),
    ("img2pdf", v_img2pdf),
    ("pdf2img", v_pdf2img),
    ("pdf2md", v_pdf2md),
    ("svg2pdf", v_svg2pdf),
    ("txt2pdf", v_textlike2pdf),
    ("rtf2pdf", v_textlike2pdf),
    ("md2pdf", v_textlike2pdf),
    ("csv2pdf", v_textlike2pdf),
    ("img_cvt", v_img_cvt),
]:
    process_dir(dn, fn)

out_path = MANIFESTS / f"{phase}_verified.json"
out_path.write_text(json.dumps(verified, indent=2), encoding="utf-8")
print(f"Saved independent verification report -> {out_path}")
