#!/usr/bin/env python3
"""
Generates PixelPage's comprehensive 450+ file multi-format test corpus in test-corpus/sources/
with Complexity tiers (simple, intermediate, complex, advanced), zero duplicate content,
and full metadata manifest in test-corpus/manifests/corpus_manifest.json.
"""
import os, sys, json, math, struct, zipfile, hashlib, random, shutil
from pathlib import Path
from io import BytesIO

from PIL import Image, ImageDraw, ImageFont
import fitz  # PyMuPDF
from reportlab.pdfgen import canvas as rl_canvas
from reportlab.lib.pagesizes import A4, LETTER, landscape, A3
from reportlab.lib import colors as rl_colors
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from docx import Document as DocxDocument
from docx.shared import Inches, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.section import WD_ORIENT
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import qn, nsdecls
import openpyxl
from openpyxl.styles import Font as XlFont, PatternFill, Alignment, Border, Side
from openpyxl.chart import BarChart, LineChart, PieChart, Reference as XlRef
from openpyxl.formatting.rule import CellIsRule, ColorScaleRule
from openpyxl.drawing.image import Image as XlImage
from pptx import Presentation
from pptx.util import Inches as PptIn, Pt as PptPt
from pptx.dml.color import RGBColor as PptRgb
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import PP_ALIGN
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE
from ebooklib import epub

ROOT = Path(__file__).resolve().parents[2]
CORPUS = ROOT / "test-corpus"
SRC = CORPUS / "sources"
MANIFESTS = CORPUS / "manifests"
FONTS_DIR = ROOT / "app" / "src" / "main" / "assets" / "fonts"

for sub in ["word", "excel", "ppt", "pdf", "html", "txt", "rtf", "md", "csv", "svg", "images", "other", "shared_assets"]:
    (SRC / sub).mkdir(parents=True, exist_ok=True)
MANIFESTS.mkdir(parents=True, exist_ok=True)

manifest = []

def record(category, rel_path, complexity, feature, fmt, meta=None):
    p = SRC / rel_path
    data = p.read_bytes()
    manifest.append({
        "id": f"{category}_{len([m for m in manifest if m['category']==category])+1:03d}",
        "category": category,
        "format": fmt,
        "complexity": complexity,
        "feature": feature,
        "path": str(p.relative_to(ROOT)).replace("\\", "/"),
        "size": len(data),
        "sha256": hashlib.sha256(data).hexdigest()[:16],
        "meta": meta or {}
    })

def make_sample_png(name, w=320, h=180, mode="chart", seed=1):
    rng = random.Random(seed)
    p = SRC / "shared_assets" / name
    im = Image.new("RGBA" if mode == "crest" else "RGB", (w, h), (255, 255, 255, 0) if mode == "crest" else (245, 248, 252))
    dr = ImageDraw.Draw(im)
    if mode == "crest":
        cx, cy = w // 2, h // 2
        r = min(w, h) // 2 - 12
        c1 = (rng.randint(20, 90), rng.randint(80, 140), rng.randint(40, 160), 255)
        dr.ellipse((cx - r, cy - r, cx + r, cy + r), outline=c1, width=10, fill=(240, 248, 244, 255))
        dr.ellipse((cx - r + 24, cy - r + 24, cx + r - 24, cy + r - 24), outline=(30, 58, 138, 255), width=4)
        dr.polygon([(cx, cy - r//2), (cx + r//3, cy), (cx, cy + r//2), (cx - r//3, cy)], fill=(30, 58, 138, 210))
        dr.text((cx - 48, cy - 8), f"SEAL-{seed}", fill=(255, 255, 255, 255))
    elif mode == "chart":
        dr.rectangle((10, 10, w - 10, h - 10), fill=(255, 255, 255), outline=(203, 213, 225), width=2)
        for i in range(6):
            bh = rng.randint(30, h - 55)
            x0 = 30 + i * ((w - 60) // 6)
            dr.rectangle((x0, h - 25 - bh, x0 + 30, h - 25), fill=(37 + i * 25, 99 + (i * 15) % 120, 235 - i * 20))
    elif mode == "photo":
        for y in range(h):
            r = int(30 + 180 * y / h)
            g = int(70 + (seed * 23) % 100)
            b = int(200 - 110 * y / h)
            dr.line([(0, y), (w, y)], fill=(r, g, b))
        dr.ellipse((w // 4, h // 5, w * 3 // 4, h * 4 // 5), fill=(251, 191, 36))
    elif mode == "scan_doc":
        im = Image.new("RGB", (w, h), (252, 251, 248))
        dr = ImageDraw.Draw(im)
        dr.rectangle((24, 24, w - 24, h - 24), outline=(180, 180, 180), width=2)
        try:
            fnt_h = ImageFont.truetype("arial.ttf", max(22, h // 32))
            fnt_b = ImageFont.truetype("arial.ttf", max(16, h // 48))
        except Exception:
            fnt_h = fnt_b = ImageFont.load_default()
        dr.text((48, 48), f"SCANNED DOCUMENT ARCHIVE #{seed:02d}", fill=(15, 23, 42), font=fnt_h)
        lines = [
            f"Reference ID: PP-SCAN-2026-{seed:03d}",
            f"Prepared by PixelPage Optical QA Engine on dataset #{seed}.",
            "Section 1: Executive Financial & Operational Audit",
            f"Approved Budget: ${12500 + seed * 425:,.2f}   Variance: +{seed % 9 + 1}.4%",
            "All metrics on this scanned raster page require offline OCR extraction."
        ]
        yy = 120
        for ln in lines:
            dr.text((48, yy), ln, fill=(30, 41, 59), font=fnt_b)
            yy += max(28, h // 26)
        # Draw scanned table
        tx0, ty0, cw, rh = 48, yy + 20, (w - 96) // 3, max(32, h // 22)
        hdrs = ["Item Code", "Description", "Amount"]
        rows = [[f"SKU-{seed}{r}", f"Component Unit {r}", f"${(r + 1) * (100 + seed)}.00"] for r in range(1, 5)]
        all_r = [hdrs] + rows
        for ri, row in enumerate(all_r):
            for ci, val in enumerate(row):
                x0, y0 = tx0 + ci * cw, ty0 + ri * rh
                dr.rectangle((x0, y0, x0 + cw, y0 + rh), fill=(226, 232, 240) if ri == 0 else (255, 255, 255), outline=(71, 85, 105), width=2)
                dr.text((x0 + 10, y0 + 8), val, fill=(15, 23, 42), font=fnt_b)
    im.save(p)
    return p

# Create crisp shared graphic assets (including high-res crests to reproduce word_glitch.mp4!)
PNG_CREST_GREEN = make_sample_png("crest_green.png", 640, 640, "crest", seed=7)   # large px crest scaled via XML!
PNG_CREST_DARK  = make_sample_png("crest_dark.png",  720, 720, "crest", seed=19)
PNG_CHART_A     = make_sample_png("chart_a.png",     480, 260, "chart", seed=3)
PNG_PHOTO_A     = make_sample_png("photo_a.png",     480, 320, "photo", seed=11)

# ---------------------------------------------------------------------------
# Minimal valid OLE2 Compound File Binary (CFB) builder for .doc / .xls / .ppt
# ---------------------------------------------------------------------------
def build_cfb(streams):
    """Build a valid OLE2 CFB v3 (512-byte sectors) storing arbitrary named streams."""
    sec_size = 512
    # Pad stream data into full 512-byte sectors (avoid mini-stream for simplicity: min_cutoff=4096 -> pad small streams or set cutoff=512? Standard cutoff=4096 works if we pad data >= 4096 bytes!)
    stream_bins = []
    for name, raw in streams:
        padded = raw + b"\x00" * max(0, 4096 - len(raw))
        rem = len(padded) % sec_size
        if rem:
            padded += b"\x00" * (sec_size - rem)
        stream_bins.append((name, len(raw), padded))

    # Layout: Header (at file offset 0) | Stream sectors (sid 0..S-1) | Dir sectors (sid S..S+D-1) | FAT sectors (sid S+D..S+D+F-1)
    fat = []
    cur_sid = 0
    dir_entries = [("Root Entry", 5, 0xFFFFFFFE, 0)]
    body_sectors = bytearray()

    for name, orig_len, padded in stream_bins:
        n_secs = len(padded) // sec_size
        start_sid = cur_sid
        body_sectors.extend(padded)
        for i in range(n_secs):
            fat.append(cur_sid + i + 1 if i + 1 < n_secs else 0xFFFFFFFE)
        cur_sid += n_secs
        dir_entries.append((name, 2, start_sid, orig_len))

    # Pad directory entries to multiple of 4 per sector (128 bytes each)
    while len(dir_entries) % 4 != 0:
        dir_entries.append(("", 0, 0xFFFFFFFF, 0))
    n_dir_secs = len(dir_entries) // 4
    dir_start_sid = cur_sid
    for i in range(n_dir_secs):
        fat.append(cur_sid + i + 1 if i + 1 < n_dir_secs else 0xFFFFFFFE)
    cur_sid += n_dir_secs

    # Calculate FAT sectors needed (128 u32 entries per 512-byte FAT sector)
    n_fat_secs = max(1, math.ceil((len(fat) + 2) / 128))
    while len(fat) + n_fat_secs > n_fat_secs * 128:
        n_fat_secs += 1
    fat_sids = []
    for i in range(n_fat_secs):
        fat_sids.append(cur_sid)
        fat.append(0xFFFFFFFD)  # FATSECT
        cur_sid += 1
    while len(fat) < n_fat_secs * 128:
        fat.append(0xFFFFFFFF)  # FREESECT

    # Build 512-byte Header
    hdr = bytearray(512)
    hdr[0:8] = bytes([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1])
    struct.pack_into("<HHHH", hdr, 24, 0x003E, 0x0003, 0xFFFE, 0x0009)
    struct.pack_into("<H", hdr, 32, 0x0006)
    struct.pack_into("<IIIIIIII", hdr, 44, n_fat_secs, dir_start_sid, 0, 4096, 0xFFFFFFFE, 0, 0xFFFFFFFE, 0)
    for i in range(109):
        val = fat_sids[i] if i < len(fat_sids) else 0xFFFFFFFF
        struct.pack_into("<I", hdr, 76 + i * 4, val)

    # Build Directory sectors
    dir_buf = bytearray()
    for idx, (name, obj_type, start_sec, sz) in enumerate(dir_entries):
        ent = bytearray(128)
        if obj_type != 0 and name:
            u16n = name.encode("utf-16le") + b"\x00\x00"
            ent[0:len(u16n)] = u16n
            struct.pack_into("<H", ent, 64, len(u16n))
            ent[66] = obj_type
            ent[67] = 1  # black node
            # balanced binary sibling tree links
            left = 0xFFFFFFFF
            right = 0xFFFFFFFF
            child = 1 if idx == 0 and len(dir_entries) > 1 else 0xFFFFFFFF
            if obj_type == 2 and idx + 1 < len(dir_entries) and dir_entries[idx + 1][1] == 2:
                right = idx + 1
            struct.pack_into("<III", ent, 68, left, right, child)
            struct.pack_into("<II", ent, 116, start_sec, sz)
        dir_buf.extend(ent)

    fat_buf = bytearray()
    for v in fat:
        fat_buf.extend(struct.pack("<I", v))

    return bytes(hdr) + bytes(body_sectors) + bytes(dir_buf) + bytes(fat_buf)

def make_legacy_doc(title, body_lines):
    text = (title + "\r" + "\r".join(body_lines) + "\r").encode("cp1252", errors="replace")
    wd = bytearray(2048 + len(text) + 64)
    struct.pack_into("<HH", wd, 0, 0xA5EC, 0x00C1)  # Word FIB magic
    struct.pack_into("<I", wd, 0x004C, len(text))   # ccpText
    struct.pack_into("<I", wd, 0x01A2, 0)           # fcClx
    # Place text at offset 2048 and piece table in 0Table
    wd[2048:2048 + len(text)] = text
    # Build CLX with PCD pointing fc = 2048 (cp1252 encoded bit 0x40000000 = 1)
    tbl = bytearray()
    tbl.append(2)  # Pcdt
    pcd_len = 8 + 8  # 2 CPs (0, ccpText) + 1 PCD (8 bytes)
    tbl.extend(struct.pack("<I", pcd_len))
    tbl.extend(struct.pack("<II", 0, len(text)))
    fc_flag = (2048 * 2) | 0x40000000
    tbl.extend(struct.pack("<HIH", 0, fc_flag, 0))
    struct.pack_into("<I", wd, 0x01A2, 0)
    struct.pack_into("<I", wd, 0x01A6, len(tbl))    # lcbClx
    return build_cfb([("WordDocument", bytes(wd)), ("0Table", bytes(tbl))])

def make_legacy_xls(sheets):
    """Build valid BIFF8 Workbook CFB stream with BOUNDSHEET + BOF + LABELSST + NUMBER + EOF."""
    def biff_rec(rt, payload=b""):
        return struct.pack("<HH", rt, len(payload)) + payload

    # Collect unique strings for SST
    sst_list = []
    sst_map = {}
    for _, rows in sheets:
        for r in rows:
            for v in r:
                if not isinstance(v, (int, float)):
                    s = str(v)
                    if s not in sst_map:
                        sst_map[s] = len(sst_list)
                        sst_list.append(s)

    # Globals substream
    glob = bytearray()
    glob += biff_rec(0x0809, struct.pack("<HHHHII", 0x0600, 0x0005, 0x0DBB, 0x07CC, 0, 0))  # BOF Globals
    # Dummy codepage UTF-16LE
    glob += biff_rec(0x0042, struct.pack("<H", 1200))

    boundsheet_patches = []
    for sname, _ in sheets:
        b = sname.encode("latin1", errors="replace")[:31]
        pos = len(glob)
        boundsheet_patches.append((pos, b))
        glob += biff_rec(0x0085, struct.pack("<IHBB", 0, 0, len(b), 0) + b)

    # SST record (0x00FC)
    sst_pay = bytearray(struct.pack("<II", len(sst_list), len(sst_list)))
    for s in sst_list:
        u = s.encode("utf-16le")
        sst_pay += struct.pack("<HB", len(s), 1) + u
    glob += biff_rec(0x00FC, bytes(sst_pay))
    glob += biff_rec(0x000A)  # EOF

    # Worksheet substreams
    ws_streams = bytearray()
    for idx, (sname, rows) in enumerate(sheets):
        off = len(glob) + len(ws_streams)
        # Patch BOUNDSHEET offset
        pos, b = boundsheet_patches[idx]
        struct.pack_into("<I", glob, pos + 4, off)
        ws = bytearray()
        ws += biff_rec(0x0809, struct.pack("<HHHHII", 0x0600, 0x0010, 0x0DBB, 0x07CC, 0, 0))
        for ri, row in enumerate(rows):
            for ci, val in enumerate(row):
                if isinstance(val, (int, float)) and not isinstance(val, bool):
                    ws += biff_rec(0x0203, struct.pack("<HHHd", ri, ci, 0, float(val)))
                else:
                    sidx = sst_map[str(val)]
                    ws += biff_rec(0x00FD, struct.pack("<HHHI", ri, ci, 0, sidx))
        ws += biff_rec(0x000A)
        ws_streams += ws

    return build_cfb([("Workbook", bytes(glob + ws_streams))])

def make_legacy_ppt(slides):
    """Build valid binary PPT CFB stream with TextCharsAtom / SlidePersistAtom atoms readable by parseLegacyPpt."""
    def atom(ver_inst, rtype, data):
        return struct.pack("<HHI", ver_inst, rtype, len(data)) + data
    def container(rtype, inner):
        return struct.pack("<HHI", 0x000F, rtype, len(inner)) + inner

    slide_blobs = bytearray()
    for title, bullets in slides:
        s_inner = bytearray()
        t_b = title.encode("utf-16le")
        s_inner += atom(0, 0x0FA0, t_b)  # TextCharsAtom
        b_b = ("\r".join(bullets)).encode("utf-16le")
        s_inner += atom(0, 0x0FA0, b_b)
        slide_blobs += container(0x03EE, bytes(s_inner))  # RT_Slide
    doc = container(0x03E8, bytes(slide_blobs))
    return build_cfb([("PowerPoint Document", doc)])

# ===========================================================================
# 1. WORD (50 FILES: 47 DOCX + 3 CFB DOC)
# ===========================================================================
def add_vml_watermark_header(section, image_path, size_css="width:450pt;height:450pt", washout=True):
    """Add MS Word VML picture watermark in section header (reproduces DWLR bug!)."""
    hdr = section.header
    hdr.is_linked_to_previous = False
    rel_id, _ = hdr.part.get_or_add_image(str(image_path))
    p = hdr.paragraphs[0]
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    wash = ' gain="19661f" blacklevel="22938f"' if washout else ''
    r = p.add_run()
    pict = parse_xml(f'''
      <w:pict {nsdecls("w", "r")} xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
        <v:shape id="WordPictureWatermark1" type="#_x0000_t75"
          style="position:absolute;left:0;text-align:left;margin-left:0;margin-top:0;{size_css};z-index:-251657216;mso-position-horizontal:center;mso-position-horizontal-relative:margin;mso-position-vertical:center;mso-position-vertical-relative:margin"
          o:allowincell="f">
          <v:imagedata r:id="{rel_id}" o:title="Watermark"{wash}/>
        </v:shape>
      </w:pict>
    ''')
    r._r.append(pict)

def add_anchor_image(paragraph, image_path, w_pt, h_pt, x_pt=180, y_pt=120, behind=True, wrap="wrapNone", rel_h="margin", rel_v="paragraph", align_h=None, align_v=None, opacity=1.0):
    rel_id, _ = paragraph.part.get_or_add_image(str(image_path))
    cx, cy = int(w_pt * 12700), int(h_pt * 12700)
    ox, oy = int(x_pt * 12700), int(y_pt * 12700)
    pos_h = f'<wp:align>{align_h}</wp:align>' if align_h else f'<wp:posOffset>{ox}</wp:posOffset>'
    pos_v = f'<wp:align>{align_v}</wp:align>' if align_v else f'<wp:posOffset>{oy}</wp:posOffset>'
    alpha_xml = f'<a:alphaModFix amt="{int(opacity * 100000)}"/>' if opacity < 0.999 else ''
    wrap_xml = '<wp:wrapSquare wrapText="bothSides"/>' if wrap == 'wrapSquare' else ('<wp:wrapTopAndBottom/>' if wrap == 'wrapTopAndBottom' else '<wp:wrapNone/>')
    xml = f'''
      <w:drawing {nsdecls("w", "wp", "a", "pic", "r")}>
        <wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="251658240" behindDoc="{1 if behind else 0}" locked="0" layoutInCell="1" allowOverlap="1">
          <wp:simplePos x="0" y="0"/>
          <wp:positionH relativeFrom="{rel_h}">{pos_h}</wp:positionH>
          <wp:positionV relativeFrom="{rel_v}">{pos_v}</wp:positionV>
          <wp:extent cx="{cx}" cy="{cy}"/>
          <wp:docPr id="99" name="AnchorImage"/>
          {wrap_xml}
          <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
            <pic:pic>
              <pic:nvPicPr><pic:cNvPr id="99" name="anchor.png"/><pic:cNvPicPr/></pic:nvPicPr>
              <pic:blipFill><a:blip r:embed="{rel_id}">{alpha_xml}</a:blip><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
              <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
            </pic:pic>
          </a:graphicData></a:graphic>
        </wp:anchor>
      </w:drawing>
    '''
    paragraph.add_run()._r.append(parse_xml(xml))

def add_page_number_footer(section, prefix="Page "):
    ftr = section.footer
    p = ftr.paragraphs[0]
    p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    p.add_run(prefix)
    p.add_run()._r.append(parse_xml(f'<w:fldSimple {nsdecls("w")} w:instr="PAGE"/>'))
    p.add_run(" of ")
    p.add_run()._r.append(parse_xml(f'<w:fldSimple {nsdecls("w")} w:instr="NUMPAGES"/>'))

def set_cell_bg(cell, hex_col):
    cell._tc.get_or_add_tcPr().append(parse_xml(f'<w:shd {nsdecls("w")} w:fill="{hex_col}"/>'))

def set_cell_borders(cell, col="334155", sz="6"):
    cell._tc.get_or_add_tcPr().append(parse_xml(f'''
      <w:tcBorders {nsdecls("w")}>
        <w:top w:val="single" w:sz="{sz}" w:space="0" w:color="{col}"/>
        <w:left w:val="single" w:sz="{sz}" w:space="0" w:color="{col}"/>
        <w:bottom w:val="single" w:sz="{sz}" w:space="0" w:color="{col}"/>
        <w:right w:val="single" w:sz="{sz}" w:space="0" w:color="{col}"/>
      </w:tcBorders>
    '''))

print("Generating 50 Word test files...")
word_specs = [
    ("simple", "Simple paragraphs"),
    ("simple", "Multiple font families"),
    ("simple", "Different font sizes"),
    ("simple", "Bold italic underline"),
    ("simple", "Coloured text and highlighting"),
    ("simple", "Multilevel headings"),
    ("simple", "Numbered and bulleted lists"),
    ("intermediate", "Complex styled tables"),
    ("intermediate", "Merged table cells"),
    ("intermediate", "Coloured table backgrounds"),
    ("intermediate", "Images between paragraphs"),
    ("intermediate", "VML header watermark + washout crest"),  # Critical video reproducer!
    ("intermediate", "Images behind text (behindDoc=1)"),
    ("intermediate", "Text wrapping around images"),
    ("intermediate", "Shapes and DrawingML diagrams"),
    ("complex", "Page background and borders"),
    ("complex", "Headers and footers"),
    ("complex", "Page numbering fields"),
    ("complex", "Multiple page layouts landscape+portrait"),
    ("complex", "Page breaks and custom margins"),
    ("advanced", "VTU-style Academic Project Report w/ Seals & Declaration"),  # Direct DWLR report reproducer!
]

for idx in range(1, 48):
    if idx <= len(word_specs):
        comp, feat = word_specs[idx - 1]
    else:
        comp = "intermediate" if idx < 30 else ("complex" if idx < 42 else "advanced")
        feat = f"Combined Word scenario #{idx}"

    doc = DocxDocument()
    fname = f"word_{idx:02d}_{comp}.docx"
    p0 = doc.add_paragraph()
    p0.add_run(f"PixelPage Word QA #{idx:02d} — {feat}").bold = True

    if idx == 1:
        for k in range(4):
            doc.add_paragraph(f"Simple paragraph {k+1}: Clear typography verification on single-column plain prose for baseline Word layout testing.")
    elif idx == 2:
        for fam in ["Calibri", "Arial", "Times New Roman", "Georgia", "Courier New", "Cambria"]:
            p = doc.add_paragraph()
            r = p.add_run(f"Font family specimen [{fam}]: Quick brown fox jumps over the lazy dog 0123456789.")
            r.font.name = fam
            r.font.size = Pt(12)
    elif idx == 3:
        for sz in [8, 10, 12, 16, 20, 28, 36]:
            p = doc.add_paragraph()
            r = p.add_run(f"Font size {sz}pt sample line in Word document #{idx}.")
            r.font.size = Pt(sz)
    elif idx == 4:
        p = doc.add_paragraph()
        r1 = p.add_run("Bold statement "); r1.bold = True
        r2 = p.add_run("Italic emphasis "); r2.italic = True
        r3 = p.add_run("Underlined clause "); r3.underline = True
        r4 = p.add_run("Combined B+I+U"); r4.bold = True; r4.italic = True; r4.underline = True
    elif idx == 5:
        p = doc.add_paragraph()
        cols = [RGBColor(0xDC, 0x26, 0x26), RGBColor(0x1D, 0x4E, 0xD8), RGBColor(0x16, 0xA3, 0x4A)]
        for ci, col in enumerate(cols):
            r = p.add_run(f"Colored segment #{ci+1} ")
            r.font.color.rgb = col
        r_hl = p.add_run("Yellow Highlighted Key Term")
        r_hl._r.get_or_add_rPr().append(parse_xml(f'<w:highlight {nsdecls("w")} w:val="yellow"/>'))
    elif idx == 6:
        for lvl in [1, 2, 3, 2, 1]:
            doc.add_heading(f"Level {lvl} Section Heading ({idx}.{lvl})", level=lvl)
            doc.add_paragraph(f"Body text under heading level {lvl} verifying spacing before/after and outline extraction.")
    elif idx == 7:
        for bi in range(4):
            doc.add_paragraph(f"Bulleted requirement item #{bi+1}: Offline verification.", style="List Bullet")
        for ni in range(4):
            doc.add_paragraph(f"Numbered procedural step #{ni+1}: Confirm layout fidelity.", style="List Number")
    elif idx in (8, 9, 10):
        t = doc.add_table(rows=5, cols=4)
        t.style = "Table Grid"
        if idx == 9:
            t.cell(0, 0).merge(t.cell(0, 3))
            t.cell(0, 0).text = "Merged Header Row Across 4 Columns"
            t.cell(1, 0).merge(t.cell(2, 0))
            t.cell(1, 0).text = "Vert Merge"
        hdrs = ["Metric", "Q1 Value", "Q2 Value", "Delta"]
        for ri in range(5):
            for ci in range(4):
                c = t.cell(ri, ci)
                if idx == 9 and ((ri == 0 and ci > 0) or (ri == 2 and ci == 0)):
                    continue
                if ri == 0 and idx != 9:
                    c.text = hdrs[ci]
                    set_cell_bg(c, "1E3A8A")
                    if c.paragraphs[0].runs:
                        c.paragraphs[0].runs[0].font.color.rgb = RGBColor(255, 255, 255)
                        c.paragraphs[0].runs[0].bold = True
                elif not c.text:
                    c.text = f"Row {ri} Col {ci} ({ri * 100 + idx})"
                    if idx == 10:
                        set_cell_bg(c, "EFF6FF" if ri % 2 == 0 else "FEF3C7")
                set_cell_borders(c)
    elif idx == 11:
        doc.add_paragraph("Paragraph above centered figure:")
        pi = doc.add_paragraph()
        pi.alignment = WD_ALIGN_PARAGRAPH.CENTER
        pi.add_run().add_picture(str(PNG_CHART_A), width=Inches(3.2))
        doc.add_paragraph("Paragraph directly below inline image confirming vertical spacing without overlap.")
    elif idx == 12:
        # VML header picture watermark with washout + units in inches/pt!
        add_vml_watermark_header(doc.sections[0], PNG_CREST_DARK, size_css="width:4in;height:4in", washout=True)
        for k in range(14):
            doc.add_paragraph(f"Line {k+1}: Body paragraph over washed-out centered VML watermark must stay legible and unclipped.")
    elif idx == 13:
        p_anc = doc.add_paragraph()
        add_anchor_image(p_anc, PNG_CREST_GREEN, 160, 160, x_pt=180, y_pt=60, behind=True, wrap="wrapNone", rel_h="margin", rel_v="page", align_h="center", opacity=0.3)
        for k in range(10):
            doc.add_paragraph(f"Foreground text line {k+1} over semi-transparent behindDoc=1 anchored image.")
    elif idx == 14:
        p_anc = doc.add_paragraph()
        add_anchor_image(p_anc, PNG_PHOTO_A, 150, 100, x_pt=0, y_pt=0, behind=False, wrap="wrapSquare", rel_h="column", rel_v="paragraph")
        p_txt = doc.add_paragraph("This paragraph is positioned alongside a wrapSquare anchored picture. In a broken renderer, this text collides right across the bitmap box instead of clearing beside or below the anchored image bounds cleanly. Adding extra sentences to confirm wrapping behavior over multiple lines.")
    elif idx == 15:
        # DrawingML vector shape + textbox inside body
        p_shp = doc.add_paragraph()
        p_shp.add_run()._r.append(parse_xml(f'''
          <w:drawing {nsdecls("w","wp","a","r")} xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">
            <wp:inline distT="0" distB="0" distL="0" distR="0">
              <wp:extent cx="3600000" cy="900000"/>
              <wp:docPr id="51" name="ProcessBox"/>
              <a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">
                <wps:wsp><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="3600000" cy="900000"/></a:xfrm><a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="DBEAFE"/></a:solidFill><a:ln w="19050"><a:solidFill><a:srgbClr val="1D4ED8"/></a:solidFill></a:ln></wps:spPr>
                <wps:txbx><w:txbxContent><w:p><w:r><w:rPr><w:b/><w:color w:val="1E3A8A"/></w:rPr><w:t>Vector Rounded Shape Callout #{idx}</w:t></w:r></w:p></w:txbxContent></wps:txbx></wps:wsp>
              </a:graphicData></a:graphic>
            </wp:inline>
          </w:drawing>
        '''))
        doc.add_paragraph("Body paragraph following DrawingML vector shape box.")
    elif idx == 16:
        # Page background fill + page borders
        doc.element.insert(0, parse_xml(f'<w:background {nsdecls("w")} w:color="F0FDF4"/>'))
        doc.sections[0]._sectPr.append(parse_xml(f'''
          <w:pgBorders {nsdecls("w")} w:offsetFrom="page">
            <w:top w:val="single" w:sz="18" w:space="24" w:color="15803D"/>
            <w:left w:val="single" w:sz="18" w:space="24" w:color="15803D"/>
            <w:bottom w:val="single" w:sz="18" w:space="24" w:color="15803D"/>
            <w:right w:val="single" w:sz="18" w:space="24" w:color="15803D"/>
          </w:pgBorders>
        '''))
        for k in range(6):
            doc.add_paragraph(f"Framed green page document content line {k+1}.")
    elif idx in (17, 18):
        doc.sections[0].header.paragraphs[0].text = f"CONFIDENTIAL HEADER — Document #{idx}"
        add_page_number_footer(doc.sections[0], f"Doc #{idx} · Page ")
        for p_i in range(28):
            doc.add_paragraph(f"Multi-page paragraph {p_i+1} verifying repeating header and dynamic PAGE/NUMPAGES footer across page breaks.")
    elif idx == 19:
        doc.add_paragraph("Section 1 (Portrait A4): Introductory overview and financial summary.")
        t = doc.add_table(rows=3, cols=3); t.style = "Table Grid"
        for r in range(3):
            for c in range(3):
                t.cell(r, c).text = f"S1-R{r}C{c}"
        sec2 = doc.add_section()
        sec2.orientation = WD_ORIENT.LANDSCAPE
        sec2.page_width, sec2.page_height = sec2.page_height, sec2.page_width
        doc.add_paragraph("Section 2 (Landscape): Wide matrix layout requiring dynamic page geometry per section.")
    elif idx == 20:
        doc.sections[0].top_margin = Inches(1.25)
        doc.sections[0].left_margin = Inches(1.25)
        doc.add_paragraph("Page 1 before explicit manual page break.")
        doc.add_page_break()
        doc.add_paragraph("Page 2 cleanly started after w:br type='page'.")
    elif idx == 21:
        # EXACT DWLR-STYLE UNIVERSITY REPORT REPRODUCER (Seals + Declaration + Certificate + Table + Watermark!)
        sec = doc.sections[0]
        sec.different_first_page_header_footer = True
        add_vml_watermark_header(sec, PNG_CREST_DARK, size_css="width:3.5in;height:3.5in", washout=True)
        add_page_number_footer(sec, "Dept of CSE, CITNC · Page ")
        for txt, sz, col, bld in [
            ("CAMBRIDGE INSTITUTE OF TECHNOLOGY NORTH CAMPUS", 12, RGBColor(0,0,0), True),
            ("KUNDANA, BENGALURU - 562110, KARNATAKA", 10, RGBColor(0x33,0x41,0x55), False),
            ("VISVESVARAYA TECHNOLOGICAL UNIVERSITY", 15, RGBColor(0x1D,0x4E,0xD8), True),
            ("JNANA SANGAMA, BELAGAVI - 590018", 10, RGBColor(0x33,0x41,0x55), False),
        ]:
            p = doc.add_paragraph(); p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            r = p.add_run(txt); r.font.size = Pt(sz); r.bold = bld; r.font.color.rgb = col
        # Small crest with VML in units! (Previously caused huge 480pt overlap!)
        p_logo = doc.add_paragraph(); p_logo.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p_logo.add_run().add_picture(str(PNG_CREST_GREEN), width=Inches(1.1))
        pt = doc.add_paragraph(); pt.alignment = WD_ALIGN_PARAGRAPH.CENTER
        rt = pt.add_run('"REAL TIME GROUND WATER RESOURCES EVALUATION USING DWLR DATA"')
        rt.bold = True; rt.font.size = Pt(13)
        sub = doc.add_table(rows=4, cols=2)
        for ri, row_d in enumerate([("Student Name", "USN"), ("Prajwal P K", "1AJ23CS107"), ("Prekshith Gowda", "1AJ23CS113"), ("Rayan Khan", "1AJ23CS122")]):
            sub.cell(ri, 0).text = row_d[0]; sub.cell(ri, 1).text = row_d[1]
        doc.add_page_break()
        # Page 2: Certificate (over watermark header!)
        h_cert = doc.add_paragraph(); h_cert.alignment = WD_ALIGN_PARAGRAPH.CENTER
        rc = h_cert.add_run("CERTIFICATE"); rc.bold = True; rc.font.size = Pt(16)
        doc.add_paragraph("Certified that the project work entitled Real Time Ground Water Resources Evaluation using DWLR Data is a bonafide work carried out by Prajwal P K, Prekshith Gowda, and Rayan Khan.")
        sig_t = doc.add_table(rows=3, cols=2); sig_t.style = "Table Grid"
        for ri, row_d in enumerate([("Name of Internal Examiner", "Signature with Date"), ("Examiner A", "____________"), ("Examiner B", "____________")]):
            sig_t.cell(ri, 0).text = row_d[0]; sig_t.cell(ri, 1).text = row_d[1]
        doc.add_page_break()
        # Page 3: Declaration + signature table
        h_decl = doc.add_paragraph(); h_decl.alignment = WD_ALIGN_PARAGRAPH.CENTER
        rd = h_decl.add_run("DECLARATION"); rd.bold = True; rd.font.size = Pt(16)
        doc.add_paragraph("We declare that this project report is our original work submitted for the Bachelor of Engineering degree.")
        dtbl = doc.add_table(rows=4, cols=3); dtbl.style = "Table Grid"
        for ri, row_d in enumerate([("Name", "USN", "Signature"), ("Prajwal P K", "1AJ23CS107", ""), ("Prekshith Gowda", "1AJ23CS113", ""), ("Rayan Khan", "1AJ23CS122", "")]):
            for ci, val in enumerate(row_d):
                dtbl.cell(ri, ci).text = val; set_cell_borders(dtbl.cell(ri, ci))
        doc.add_page_break()
        # Page 4: Acknowledgement + Abstract
        doc.add_heading("ACKNOWLEDGEMENT", level=1)
        doc.add_paragraph("We express our sincere gratitude to the faculty and department for guidance throughout this engineering project.")
    else:
        # Varied unique complex/advanced combinations for cases 22..47
        add_page_number_footer(doc.sections[0], f"Report #{idx} · ")
        if idx % 3 == 0:
            doc.sections[0].header.paragraphs[0].text = f"PixelPage Engineering Spec #{idx:02d}"
        if idx % 5 == 0:
            add_vml_watermark_header(doc.sections[0], PNG_CREST_DARK, size_css="width:3.2in;height:3.2in", washout=True)
        doc.add_heading(f"Enterprise Specification Document #{idx:02d}", level=1)
        for sec_i in range(1, 3 + (idx % 3)):
            doc.add_heading(f"Module {sec_i}: Architecture & Metrics (ID {idx}.{sec_i})", level=2)
            p = doc.add_paragraph()
            r = p.add_run(f"Paragraph {idx}.{sec_i} written in balanced typography with sample budget ${1000 * idx + sec_i * 75:,}. ")
            r.bold = (idx % 2 == 0)
            p.add_run("Follow-up descriptive text verifying wrapping, margins, list items, and inline figures cleanly.")
            for bi in range(2):
                doc.add_paragraph(f"Item {idx}.{sec_i}.{bi+1}: Verified invariant check", style="List Bullet" if idx % 2 else "List Number")
        t = doc.add_table(rows=4, cols=3 + (idx % 2)); t.style = "Table Grid"
        for ri in range(4):
            for ci in range(3 + (idx % 2)):
                c = t.cell(ri, ci)
                c.text = f"H{ci+1}" if ri == 0 else f"V_{idx}_{ri}_{ci}"
                if ri == 0: set_cell_bg(c, "1E293B"); c.paragraphs[0].runs[0].font.color.rgb = RGBColor(255,255,255)
                set_cell_borders(c)
        if idx % 2 == 1:
            pi = doc.add_paragraph(); pi.alignment = WD_ALIGN_PARAGRAPH.CENTER
            pi.add_run().add_picture(str(PNG_CHART_A if idx % 4 == 1 else PNG_PHOTO_A), width=Inches(2.4 + (idx % 3) * 0.4))
        if idx >= 38:
            doc.add_page_break()
            doc.add_heading(f"Appendix Dataset #{idx}", level=2)
            for k in range(10):
                doc.add_paragraph(f"Appendix entry {k+1} for document #{idx} spanning multiple pages cleanly.")

    out_p = SRC / "word" / fname
    doc.save(str(out_p))
    record("word", f"word/{fname}", comp, feat, "docx")

# Plus 3 valid legacy binary .doc CFB files (48..50)
for d_i, (comp, feat, lines) in enumerate([
    ("simple", "Legacy CFB DOC simple prose", ["Legacy Word Document 97-2003 sample prose.", "Second line verifying CP1252 piece table extraction.", "Third line with clean paragraph flow."]),
    ("intermediate", "Legacy CFB DOC technical memo", ["MEMORANDUM: Legacy Binary Format Test #49", "Subject: Offline CFB Piece-Table Extraction Verification", "Action: Confirm readable headings and multi-paragraph output."]),
    ("complex", "Legacy CFB DOC multi-section notes", ["Section 1: Overview of Legacy Binary DOC Support", "Section 2: Detailed Paragraphs for Word Viewer & WORD->PDF", "Metric A: 98.5%  |  Metric B: 1042 units", "Conclusion: Verified without network."]),
], start=48):
    fname = f"word_{d_i:02d}_{comp}_legacy.doc"
    (SRC / "word" / fname).write_bytes(make_legacy_doc(f"Legacy Word Fixture #{d_i}", lines))
    record("word", f"word/{fname}", comp, feat, "doc")

# ===========================================================================
# 2. EXCEL (50 FILES: 42 XLSX + 4 XLS + 4 ODS)
# ===========================================================================
print("Generating 50 Excel test files...")
xl_specs = [
    ("simple", "Simple data table"),
    ("simple", "Multiple worksheets"),
    ("intermediate", "Live Excel formulas (SUM/AVERAGE/IF/ROUND)"),
    ("intermediate", "Conditional formatting rules"),
    ("intermediate", "Merged header & summary cells"),
    ("intermediate", "Different fonts and hex/theme colors"),
    ("intermediate", "Styled cell borders (thin/medium/dashed)"),
    ("intermediate", "Custom row heights and column widths"),
    ("complex", "Embedded bar & line charts"),
    ("complex", "Embedded images inside worksheet"),
    ("complex", "Frozen panes (top row & left col)"),
    ("complex", "Hidden rows and hidden columns"),
    ("complex", "Date and currency number formats"),
    ("advanced", "Large 350-row analytical dataset"),
    ("advanced", "Complex multi-sheet financial statements"),
]

for idx in range(1, 43):
    if idx <= len(xl_specs):
        comp, feat = xl_specs[idx - 1]
    else:
        comp = "intermediate" if idx < 26 else ("complex" if idx < 36 else "advanced")
        feat = f"Combined Excel scenario #{idx}"

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Summary"
    fname = f"excel_{idx:02d}_{comp}.xlsx"

    thin = Side(style="thin", color="CBD5E1")
    med  = Side(style="medium", color="1E293B")
    hdr_fill = PatternFill("solid", fgColor="1E3A8A")
    hdr_font = XlFont(name="Calibri", size=11, bold=True, color="FFFFFF")

    if idx == 1:
        ws.append(["Product", "Category", "Units", "Unit Price"])
        for r in range(1, 7):
            ws.append([f"Item {r}", "Hardware" if r % 2 else "Software", r * 12, 25.5 * r])
    elif idx == 2:
        ws.append(["Sheet 1 Summary", "Total"]); ws.append(["Alpha", 120]); ws.append(["Beta", 240])
        for sn in ["Revenue", "Expenses", "Regional"]:
            s2 = wb.create_sheet(sn)
            s2.append([sn, "Jan", "Feb", "Mar"])
            for r in range(1, 5):
                s2.append([f"Line {r}", 100 * r, 115 * r, 130 * r])
    elif idx == 3:
        ws.append(["Item", "Qty", "Price", "Subtotal", "Tax 10%", "Status"])
        for r in range(2, 7):
            ws.append([f"Part-{r}", r * 5, 19.5 + r, f"=B{r}*C{r}", f"=ROUND(D{r}*0.1,2)", f'=IF(D{r}>250,"HIGH","STD")'])
        ws.append(["TOTAL", "=SUM(B2:B6)", "=AVERAGE(C2:C6)", "=SUM(D2:D6)", "=SUM(E2:E6)", "=COUNTA(A2:A6)"])
    elif idx == 4:
        ws.append(["Region", "Sales", "Margin %"])
        for r, reg in enumerate(["North", "South", "East", "West", "Central"], start=2):
            ws.append([reg, (r * 340) % 1200 + 250, 0.08 + (r % 4) * 0.07])
        ws.conditional_formatting.add("B2:B6", CellIsRule(operator="greaterThan", formula=["700"], fill=PatternFill("solid", fgColor="DCFCE7")))
        ws.conditional_formatting.add("C2:C6", ColorScaleRule(start_type="min", start_color="FEE2E2", end_type="max", end_color="BBF7D0"))
    elif idx == 5:
        ws.merge_cells("A1:D1"); ws["A1"] = "QUARTERLY MERGED REPORT HEADER"
        ws["A1"].font = hdr_font; ws["A1"].fill = hdr_fill; ws["A1"].alignment = Alignment(horizontal="center", vertical="center")
        ws.append(["Dept", "Q1", "Q2", "Q3"])
        ws.append(["Engineering", 4200, 4500, 4800])
        ws.append(["Operations", 2100, 2300, 2500])
        ws.merge_cells("A5:B5"); ws["A5"] = "Combined Subtotal"; ws["C5"] = "=SUM(C3:C4)"; ws["D5"] = "=SUM(D3:D4)"
    elif idx in (6, 7, 8):
        cols = ["Metric", "Target", "Actual", "Notes"]
        ws.append(cols)
        for ci in range(1, 5):
            c = ws.cell(1, ci); c.fill = hdr_fill; c.font = hdr_font; c.border = Border(top=med, bottom=med, left=thin, right=thin)
        for r in range(2, 8):
            ws.append([f"KPI #{r}", 100 * r, 95 * r + idx, f"Long descriptive observation text for row {r} testing wrapping and width fit."])
            for ci in range(1, 5):
                cell = ws.cell(r, ci)
                cell.font = XlFont(name="Georgia" if r % 2 else "Arial", size=10 + (r % 3), color="1E40AF" if ci == 1 else "111827")
                cell.border = Border(top=thin, bottom=thin, left=thin, right=thin)
                cell.alignment = Alignment(wrap_text=True, vertical="center")
        ws.column_dimensions["A"].width = 20
        ws.column_dimensions["D"].width = 38
        ws.row_dimensions[1].height = 28
        ws.row_dimensions[2].height = 36
    elif idx == 9:
        ws.append(["Quarter", "Revenue", "Profit"])
        for q, rev, prf in [("Q1", 120, 32), ("Q2", 155, 44), ("Q3", 180, 58), ("Q4", 210, 74)]:
            ws.append([q, rev, prf])
        ch = BarChart(); ch.title = "Quarterly Performance"; ch.add_data(XlRef(ws, min_col=2, min_row=1, max_col=3, max_row=5), titles_from_data=True)
        ch.set_categories(XlRef(ws, min_col=1, min_row=2, max_row=5)); ws.add_chart(ch, "E2")
    elif idx == 10:
        ws.append(["Asset ID", "Photo Preview", "Valuation"])
        ws.append(["IMG-101", "Attached Below", 45000])
        img_xl = XlImage(str(PNG_PHOTO_A)); img_xl.width = 240; img_xl.height = 160
        ws.add_image(img_xl, "B4")
    elif idx in (11, 12):
        ws.freeze_panes = "B2"
        ws.append(["Code", "Name", "HiddenMetric", "VisibleValue"])
        for r in range(2, 12):
            ws.append([f"C{r}", f"Record {r}", r * 999, r * 50])
        if idx == 12:
            ws.column_dimensions["C"].hidden = True
            ws.row_dimensions[4].hidden = True
            ws.row_dimensions[5].hidden = True
    elif idx == 13:
        import datetime
        ws.append(["Invoice Date", "Account", "Amount (USD)", "Growth %"])
        for r in range(1, 7):
            ws.append([datetime.date(2026, r, 15), f"ACCT-{100+r}", 1234.56 * r, 0.045 * r])
            ws.cell(r + 1, 1).number_format = "yyyy-mm-dd"
            ws.cell(r + 1, 3).number_format = "$#,##0.00"
            ws.cell(r + 1, 4).number_format = "0.0%"
    elif idx == 14:
        ws.append(["RowID", "Timestamp", "Category", "Region", "Units", "Revenue", "FormulaNet"])
        for r in range(2, 320):
            ws.append([r - 1, f"2026-{(r%12)+1:02d}-{(r%28)+1:02d}", f"Cat-{r%5}", ["North","South","East","West"][r%4], r % 40 + 1, round((r * 13.75) % 900 + 50, 2), f"=E{r}*F{r}"])
    elif idx == 15:
        ws.merge_cells("A1:E1"); ws["A1"] = "FY2026 CONSOLIDATED INCOME STATEMENT"
        ws["A1"].fill = hdr_fill; ws["A1"].font = hdr_font
        ws.append(["Line Item", "Q1", "Q2", "Q3", "FY Total"])
        for r, (lbl, vals) in enumerate([("Gross Revenue", [42000, 48000, 53500]), ("COGS", [18000, 19500, 21000]), ("Operating Exp", [11000, 11400, 12100])], start=3):
            ws.append([lbl, *vals, f"=SUM(B{r}:D{r})"])
            for ci in range(2, 6): ws.cell(r, ci).number_format = "$#,##0"
        ws.append(["EBITDA", "=B3-B4-B5", "=C3-C4-C5", "=D3-D4-D5", "=SUM(B6:D6)"])
        s2 = wb.create_sheet("Balance Sheet"); s2.append(["Asset", "Amount"]); s2.append(["Cash", "=Summary!E6"]); s2.append(["Receivables", 28500])
    else:
        # Varied unique XLSX workbooks 16..42
        ws.append([f"Dataset {idx}", "Region", "Amount", "Tax", "Total"])
        for ci in range(1, 6): ws.cell(1, ci).fill = hdr_fill; ws.cell(1, ci).font = hdr_font
        for r in range(2, 10 + (idx % 8)):
            ws.append([f"Entry-{idx}-{r}", ["AMER", "EMEA", "APAC"][(r + idx) % 3], (r * 110 + idx * 7), f"=ROUND(C{r}*0.08,2)", f"=C{r}+D{r}"])
            ws.cell(r, 3).number_format = "$#,##0.00"; ws.cell(r, 5).number_format = "$#,##0.00"
        ws.column_dimensions["A"].width = 18; ws.column_dimensions["E"].width = 16
        if idx % 3 == 0:
            s2 = wb.create_sheet("Notes"); s2.append(["Note", "Value"]); s2.append(["Scenario", f"Test {idx}"])
        if idx % 4 == 0:
            ch = LineChart() if idx % 8 == 0 else PieChart()
            ch.title = f"Trend #{idx}"
            ch.add_data(XlRef(ws, min_col=3, min_row=1, max_row=7), titles_from_data=True)
            ch.set_categories(XlRef(ws, min_col=1, min_row=2, max_row=7))
            ws.add_chart(ch, "G2")

    out_p = SRC / "excel" / fname
    wb.save(str(out_p))
    record("excel", f"excel/{fname}", comp, feat, "xlsx")

# 4 valid ODS files (43..46)
from odf.opendocument import OpenDocumentSpreadsheet
from odf.table import Table, TableRow, TableCell
from odf.text import P as OdfP
for oid in range(43, 47):
    od = OpenDocumentSpreadsheet()
    for si in range(1, 3):
        tbl = Table(name=f"ODS_Sheet_{si}_{oid}")
        for ri in range(6):
            tr = TableRow()
            for ci in range(4):
                tc = TableCell()
                tc.addElement(OdfP(text=f"Header_{ci+1}" if ri == 0 else f"ODS_{oid}_S{si}_R{ri}C{ci}"))
                tr.addElement(tc)
            tbl.addElement(tr)
        od.spreadsheet.addElement(tbl)
    fname = f"excel_{oid:02d}_intermediate_calc.ods"
    od.save(str(SRC / "excel" / fname))
    record("excel", f"excel/{fname}", "intermediate", f"ODS multi-sheet spreadsheet #{oid}", "ods")

# 4 valid legacy BIFF8 .xls CFB files (47..50)
for xid in range(47, 51):
    fname = f"excel_{xid:02d}_intermediate_legacy.xls"
    rows1 = [["Account", "Q1", "Q2", "Notes"]] + [[f"Dept-{r}", r * 120 + xid, r * 145 + xid, f"BIFF8 Row {r}"] for r in range(1, 6)]
    rows2 = [["Summary", "Total"], ["Combined", 1500 + xid * 10]]
    (SRC / "excel" / fname).write_bytes(make_legacy_xls([(f"Sheet1_{xid}", rows1), ("Totals", rows2)]))
    record("excel", f"excel/{fname}", "intermediate", f"Legacy BIFF8 XLS workbook #{xid}", "xls")

# ===========================================================================
# 3. POWERPOINT (50 FILES: 45 PPTX + 5 PPT)
# ===========================================================================
print("Generating 50 PowerPoint test files...")
ppt_specs = [
    ("simple", "Simple text slide"),
    ("simple", "Multiple slide layouts"),
    ("intermediate", "Embedded images"),
    ("intermediate", "Preset shapes & connectors"),
    ("intermediate", "Styled slide tables"),
    ("complex", "Native OOXML charts (Bar/Pie)"),
    ("intermediate", "Different fonts and typography"),
    ("intermediate", "Coloured solid backgrounds"),
    ("complex", "Gradient fill backgrounds & shapes"),
    ("complex", "Transparent objects (alpha)"),
    ("complex", "White text layered over dark image"),
    ("complex", "Overlapping z-order shapes"),
    ("intermediate", "Slide headers footers & slide numbers"),
    ("complex", "Different slide dimensions (4:3 & portrait)"),
    ("advanced", "Complex multi-slide corporate presentation"),
]

for idx in range(1, 46):
    if idx <= len(ppt_specs):
        comp, feat = ppt_specs[idx - 1]
    else:
        comp = "intermediate" if idx < 28 else ("complex" if idx < 39 else "advanced")
        feat = f"Combined PowerPoint deck #{idx}"

    prs = Presentation()
    fname = f"ppt_{idx:02d}_{comp}.pptx"
    if idx == 14:
        prs.slide_width = PptIn(7.5); prs.slide_height = PptIn(10.0)  # Vertical / portrait
    elif idx % 5 == 0:
        prs.slide_width = PptIn(10.0); prs.slide_height = PptIn(7.5)  # 4:3
    else:
        prs.slide_width = PptIn(13.333); prs.slide_height = PptIn(7.5)  # 16:9

    def add_basic_slide(title_txt, bullets, bg_hex=None):
        s = prs.slides.add_slide(prs.slide_layouts[1])
        if bg_hex:
            fill = s.background.fill; fill.solid(); fill.fore_color.rgb = PptRgb.from_string(bg_hex)
        s.shapes.title.text = title_txt
        tf = s.placeholders[1].text_frame
        tf.text = bullets[0]
        for b in bullets[1:]:
            p = tf.add_paragraph(); p.text = b
        return s

    if idx == 1:
        add_basic_slide(f"Simple Presentation #{idx}", ["Opening key objective", "Supporting point two", "Final takeaway summary"])
    elif idx == 2:
        s0 = prs.slides.add_slide(prs.slide_layouts[0]); s0.shapes.title.text = "Cover Slide Layout"; s0.placeholders[1].text = "Subtitle metadata"
        add_basic_slide("Content Layout", ["Bullet A", "Bullet B"])
        s2 = prs.slides.add_slide(prs.slide_layouts[5]); s2.shapes.title.text = "Blank Content Title Only"
    elif idx == 3:
        s = prs.slides.add_slide(prs.slide_layouts[5]); s.shapes.title.text = f"Embedded Image Deck #{idx}"
        s.shapes.add_picture(str(PNG_PHOTO_A), PptIn(1.2), PptIn(1.6), width=PptIn(5.2))
        s.shapes.add_picture(str(PNG_CHART_A), PptIn(7.0), PptIn(1.6), width=PptIn(5.2))
    elif idx == 4:
        s = prs.slides.add_slide(prs.slide_layouts[5]); s.shapes.title.text = "Shapes & Flowchart"
        for ki, (shp_t, col, lbl) in enumerate([(MSO_SHAPE.ROUNDED_RECTANGLE, "2563EB", "Ingest"), (MSO_SHAPE.RIGHT_ARROW, "64748B", ""), (MSO_SHAPE.HEXAGON, "16A34A", "Verify")]):
            sh = s.shapes.add_shape(shp_t, PptIn(1.0 + ki * 3.8), PptIn(2.6), PptIn(2.8), PptIn(1.5))
            sh.fill.solid(); sh.fill.fore_color.rgb = PptRgb.from_string(col)
            if lbl: sh.text_frame.text = lbl
    elif idx == 5:
        s = prs.slides.add_slide(prs.slide_layouts[5]); s.shapes.title.text = "Presentation Data Table"
        tbl = s.shapes.add_table(4, 3, PptIn(1.0), PptIn(1.8), PptIn(8.0), PptIn(3.6)).table
        for r in range(4):
            for c in range(3):
                cell = tbl.cell(r, c)
                cell.text = f"Col {c+1}" if r == 0 else f"Metric {r}-{c+1}"
                if r == 0: cell.fill.solid(); cell.fill.fore_color.rgb = PptRgb(30, 58, 138)
    elif idx == 6:
        s = prs.slides.add_slide(prs.slide_layouts[5]); s.shapes.title.text = "Native PowerPoint Chart"
        cd = CategoryChartData(); cd.categories = ["Q1", "Q2", "Q3", "Q4"]; cd.add_series("Growth", (19.2, 24.5, 31.8, 38.4))
        s.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, PptIn(1.5), PptIn(1.7), PptIn(8.5), PptIn(4.8), cd)
    elif idx in (7, 8):
        s = add_basic_slide(f"Typography & Colored Canvas #{idx}", ["Georgia serif accent statement", "Courier monospace identifier: PP-07"], bg_hex="0F172A")
        for sh in s.shapes:
            if sh.has_text_frame:
                for p in sh.text_frame.paragraphs:
                    for r in p.runs: r.font.color.rgb = PptRgb(248, 250, 252); r.font.name = "Georgia"
    elif idx in (9, 10):
        s = prs.slides.add_slide(prs.slide_layouts[5]); s.shapes.title.text = "Gradients & Alpha Transparency"
        bgf = s.background.fill; bgf.gradient(); bgf.gradient_stops[0].color.rgb = PptRgb(224, 242, 254); bgf.gradient_stops[1].color.rgb = PptRgb(186, 230, 253)
        sh = s.shapes.add_shape(MSO_SHAPE.OVAL, PptIn(3.0), PptIn(2.0), PptIn(5.0), PptIn(3.5))
        sh.fill.solid(); sh.fill.fore_color.rgb = PptRgb(220, 38, 38)
        sh.fill._xPr.find(qn("a:solidFill")).find(qn("a:srgbClr")).append(parse_xml(f'<a:alpha {nsdecls("a")} val="45000"/>'))
        sh.text_frame.text = "Semi-Transparent Circle"
    elif idx in (11, 12):
        s = prs.slides.add_slide(prs.slide_layouts[5]); s.shapes.title.text = "Text Over Image & Overlapping Z-Order"
        s.shapes.add_picture(str(PNG_PHOTO_A), PptIn(1.5), PptIn(1.6), width=PptIn(9.0), height=PptIn(4.6))
        ov = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, PptIn(2.2), PptIn(2.5), PptIn(7.6), PptIn(1.8))
        ov.fill.solid(); ov.fill.fore_color.rgb = PptRgb(15, 23, 42)
        ov.fill._xPr.find(qn("a:solidFill")).find(qn("a:srgbClr")).append(parse_xml(f'<a:alpha {nsdecls("w","a")} val="72000"/>'))
        r = ov.text_frame.paragraphs[0].add_run(); r.text = "OVERLAY HEADLINE OVER PHOTO"; r.font.color.rgb = PptRgb(255,255,255); r.font.size = PptPt(24); r.font.bold = True
    else:
        # Multi-slide complex decks (13, 15..45)
        add_basic_slide(f"Deck #{idx:02d}: Executive Overview", [f"Program #{idx} Roadmap", "Offline Engine Validation", "Cross-Format Fidelity"])
        s2 = prs.slides.add_slide(prs.slide_layouts[5]); s2.shapes.title.text = f"Slide 2 Metrics (#{idx})"
        tbl = s2.shapes.add_table(3, 3, PptIn(0.8), PptIn(1.8), PptIn(5.5), PptIn(2.4)).table
        for r in range(3):
            for c in range(3): tbl.cell(r, c).text = f"D{idx}-{r}-{c}"
        s2.shapes.add_picture(str(PNG_CHART_A), PptIn(6.8), PptIn(1.8), width=PptIn(5.2))
        s3 = prs.slides.add_slide(prs.slide_layouts[5]); s3.shapes.title.text = f"Slide 3 Visual (#{idx})"
        cd = CategoryChartData(); cd.categories = ["A", "B", "C"]; cd.add_series(f"Series{idx}", (10 + idx % 15, 25 + idx % 10, 40 - idx % 12))
        s3.shapes.add_chart(XL_CHART_TYPE.BAR_CLUSTERED if idx % 2 else XL_CHART_TYPE.PIE, PptIn(1.5), PptIn(1.8), PptIn(8.0), PptIn(4.4), cd)
        tb = s3.shapes.add_textbox(PptIn(0.8), PptIn(6.6), PptIn(11.0), PptIn(0.5))
        tb.text_frame.text = f"Footer: Deck #{idx} | Slide 3"

    out_p = SRC / "ppt" / fname
    prs.save(str(out_p))
    record("ppt", f"ppt/{fname}", comp, feat, "pptx")

# 5 valid legacy binary CFB .ppt files (46..50)
for pid in range(46, 51):
    fname = f"ppt_{pid:02d}_intermediate_legacy.ppt"
    (SRC / "ppt" / fname).write_bytes(make_legacy_ppt([
        (f"Legacy PPT #{pid} Slide 1", ["Binary OLE2 PowerPoint Atom", f"Deck identifier #{pid}", "Offline parser check"]),
        (f"Legacy PPT #{pid} Slide 2", ["Second slide text content", "Bullet point A", "Bullet point B"]),
    ]))
    record("ppt", f"ppt/{fname}", "intermediate", f"Legacy CFB PPT deck #{pid}", "ppt")

# ===========================================================================
# 4. PDF (50 FILES: Simple 10, Intermediate 15, Complex 15, Advanced 10)
# ===========================================================================
print("Generating 50 PDF test files...")
pdf_specs = [
    ("simple", "Simple text paragraph"),
    ("simple", "Multiple standard fonts (Helvetica/Times/Courier)"),
    ("intermediate", "Embedded TrueType fonts + Unicode symbols"),
    ("intermediate", "Embedded raster PNG + JPEG images"),
    ("intermediate", "Bordered and borderless data tables"),
    ("intermediate", "Coloured page backgrounds & bands"),
    ("complex", "Vector graphics paths, curves, and diagrams"),
    ("complex", "Text layered over filled & translucent shapes"),
    ("complex", "Two-column academic publication layout"),
    ("intermediate", "Repeating headers and footers"),
    ("intermediate", "Multi-page numbering"),
    ("complex", "Rotated pages (90/180/270 degrees)"),
    ("complex", "Mixed page dimensions (A4/Letter/Landscape/A3)"),
    ("complex", "Scanned raster image-only PDF (OCR target)"),
    ("advanced", "Complex mixed financial + vector + table report"),
]

# Register bundled TTFs from assets/fonts for embedded-font PDFs!
PDF_CARLITO = FONTS_DIR / "Carlito_400Regular.ttf"
PDF_TINOS = FONTS_DIR / "Tinos_400Regular.ttf"
if PDF_CARLITO.exists(): pdfmetrics.registerFont(TTFont("PP_Carlito", str(PDF_CARLITO)))
if PDF_TINOS.exists():   pdfmetrics.registerFont(TTFont("PP_Tinos", str(PDF_TINOS)))

for idx in range(1, 51):
    if idx <= len(pdf_specs):
        comp, feat = pdf_specs[idx - 1]
    elif idx <= 10:
        comp, feat = "simple", f"Simple PDF prose & bullet test #{idx}"
    elif idx <= 25:
        comp, feat = "intermediate", f"Intermediate PDF multi-table & formatting test #{idx}"
    elif idx <= 40:
        comp, feat = "complex", f"Complex PDF multi-column / vector / chart test #{idx}"
    else:
        comp, feat = "advanced", f"Advanced real-world multi-page mixed PDF #{idx}"

    fname = f"pdf_{idx:02d}_{comp}.pdf"
    out_p = SRC / "pdf" / fname

    if idx == 14 or idx in (37, 48):
        # Scanned raster image-only PDFs (no native text layer -> OCR test!)
        doc_img = fitz.open()
        for sp_i in range(1, 3):
            scan_png = make_sample_png(f"scan_pdf_{idx}_p{sp_i}.png", 1240, 1754, "scan_doc", seed=idx * 10 + sp_i)
            pg = doc_img.new_page(width=595, height=842)
            pg.insert_image(pg.rect, filename=str(scan_png))
        doc_img.save(str(out_p))
        doc_img.close()
        record("pdf", f"pdf/{fname}", comp, feat, "pdf", {"scanned": True, "pages": 2})
        continue

    c = rl_canvas.Canvas(str(out_p), pagesize=A4)
    W, H = A4

    def draw_table_rl(x0, y_top, col_ws, row_h, rows, border=True, hdr_bg="#1E3A8A"):
        yy = y_top
        for ri, row in enumerate(rows):
            xx = x0
            for ci, txt in enumerate(row):
                cw = col_ws[ci]
                if ri == 0 and hdr_bg:
                    c.setFillColor(rl_colors.HexColor(hdr_bg))
                    c.rect(xx, yy - row_h, cw, row_h, fill=1, stroke=0)
                    c.setFillColor(rl_colors.white)
                    c.setFont("Helvetica-Bold", 10)
                else:
                    c.setFillColor(rl_colors.HexColor("#F8FAFC") if ri % 2 == 0 else rl_colors.white)
                    c.rect(xx, yy - row_h, cw, row_h, fill=1, stroke=0)
                    c.setFillColor(rl_colors.black)
                    c.setFont("Helvetica", 9.5)
                if border:
                    c.setStrokeColor(rl_colors.HexColor("#64748B"))
                    c.rect(xx, yy - row_h, cw, row_h, fill=0, stroke=1)
                c.drawString(xx + 6, yy - row_h + 7, str(txt))
                xx += cw
            yy -= row_h

    if idx <= 10:
        c.setFont("Times-Bold" if idx == 2 else "Helvetica-Bold", 16)
        c.drawString(54, H - 64, f"Simple Document #{idx}: {feat}")
        c.setFont("Courier" if idx == 2 else "Helvetica", 11)
        for k in range(8):
            c.drawString(54, H - 104 - k * 22, f"Paragraph line {k+1}: Validating text flow and baseline fidelity in PDF #{idx}.")
        c.showPage()
    elif idx == 3 or idx == 11:
        f1 = "PP_Carlito" if "PP_Carlito" in pdfmetrics.getRegisteredFontNames() else "Helvetica"
        f2 = "PP_Tinos" if "PP_Tinos" in pdfmetrics.getRegisteredFontNames() else "Times-Roman"
        for pno in range(1, 4):
            c.setFont(f1, 14); c.drawString(50, H - 54, f"Embedded Font Showcase (Carlito/Tinos) — Page {pno}")
            c.setFont(f2, 11); c.drawString(50, H - 90, f"Unicode glyphs: € 1,240.50 · 45° · α + β = γ · Check ✓ — Doc #{idx}")
            c.setFont("Helvetica", 9); c.drawRightString(W - 50, 28, f"Page {pno} of 3")
            c.showPage()
    elif idx == 4:
        c.setFont("Helvetica-Bold", 14); c.drawString(50, H - 54, "Embedded Image Showcase (PNG + Photo)")
        c.drawImage(str(PNG_PHOTO_A), 50, H - 300, width=240, height=160)
        c.drawImage(str(PNG_CHART_A), 310, H - 300, width=240, height=160)
        c.drawString(50, H - 340, "Caption: Raster images must survive PDF->Word, PDF->PPT, and PDF->IMG.")
        c.showPage()
    elif idx == 5 or (15 <= idx <= 25):
        c.setFont("Helvetica-Bold", 14); c.drawString(48, H - 50, f"Structured Data Table Report #{idx}")
        rows = [["Code", "Category", "Units", "Revenue", "Growth"]] + [
            [f"P-{idx}{r}", ["Cloud", "AI", "Data", "Edge"][r % 4], str(r * 25 + idx), f"{(r * 1450 + idx * 33):.2f}", f"{3.5 + r:.1f}%"]
            for r in range(1, 9)
        ]
        draw_table_rl(48, H - 80, [75, 105, 80, 120, 90], 24, rows, border=(idx % 2 == 1))
        c.showPage()
    elif idx in (6, 7, 8):
        c.setFillColor(rl_colors.HexColor("#EFF6FF")); c.rect(0, 0, W, H, fill=1, stroke=0)
        c.setFillColor(rl_colors.HexColor("#1E3A8A")); c.roundRect(44, H - 150, W - 88, 90, 12, fill=1, stroke=0)
        c.setFillColor(rl_colors.white); c.setFont("Helvetica-Bold", 18); c.drawString(64, H - 102, f"Vector Banner & Layered Shape Text #{idx}")
        c.setStrokeColor(rl_colors.HexColor("#DC2626")); c.setLineWidth(2.5)
        c.bezier(60, H - 300, 180, H - 200, 320, H - 380, 480, H - 240)
        c.circle(160, H - 380, 45, stroke=1, fill=0)
        c.setFillColor(rl_colors.HexColor("#0F172A")); c.setFont("Helvetica", 11)
        c.drawString(230, H - 380, "Annotation text aligned beside geometric vector diagrams.")
        c.showPage()
    elif idx in (9, 26, 27, 28):
        c.setFont("Helvetica-Bold", 15); c.drawCentredString(W / 2, H - 54, f"Two-Column IEEE Research Article #{idx}")
        for ln_i in range(24):
            y_l = H - 100 - ln_i * 22
            c.setFont("Helvetica", 9.5)
            c.drawString(44, y_l, f"Left col line {ln_i+1}: Distributed layout sample text #{idx}.")
            c.drawString(W / 2 + 16, y_l, f"Right col line {ln_i+1}: Independent vertical column flow.")
        c.showPage()
    elif idx == 12:
        for rot, lbl in [(0, "0° Normal"), (90, "90° Clockwise"), (180, "180° Inverted"), (270, "270° Landscape Rotated")]:
            c.setPageRotation(rot); c.setFont("Helvetica-Bold", 16)
            c.drawString(72, H - 90, f"Rotated Page Test: {lbl}")
            c.showPage()
    elif idx == 13:
        for psz, lbl in [(A4, "A4 Portrait"), (landscape(LETTER), "Letter Landscape"), (A3, "A3 Large")]:
            c.setPageSize(psz); pw, ph = psz
            c.setFont("Helvetica-Bold", 15); c.drawString(54, ph - 60, f"Dimension Check: {lbl} ({int(pw)}x{int(ph)}pt)")
            c.showPage()
    else:
        # Complex / Advanced multi-page mixed content PDFs (29..50, skipping already built)
        for pno in range(1, 3 + (idx % 3)):
            c.setFillColor(rl_colors.HexColor("#1E293B")); c.rect(0, H - 56, W, 56, fill=1, stroke=0)
            c.setFillColor(rl_colors.white); c.setFont("Helvetica-Bold", 13)
            c.drawString(42, H - 36, f"PixelPage Enterprise Audit Report #{idx:02d} — Page {pno}")
            c.setFillColor(rl_colors.black); c.setFont("Helvetica", 10.5)
            c.drawString(42, H - 92, f"Section {pno}: Comprehensive text + bordered table + graphic diagram benchmark.")
            rows = [["ID", "Metric", "2025", "2026", "Variance"]] + [
                [f"M{idx}{r}", f"Indicator {r}", f"{100+r*15}", f"{120+r*19}", f"+{(r*4)%15+2}%"] for r in range(1, 6)
            ]
            draw_table_rl(42, H - 120, [55, 165, 85, 85, 85], 22, rows, border=True)
            c.drawImage(str(PNG_CHART_A if pno % 2 else PNG_PHOTO_A), 42, 160, width=260, height=150)
            c.setFont("Helvetica", 8.5); c.setFillColor(rl_colors.HexColor("#475569"))
            c.drawString(42, 28, f"Confidential Document #{idx:02d}"); c.drawRightString(W - 42, 28, f"Page {pno}")
            c.showPage()
    c.save()
    record("pdf", f"pdf/{fname}", comp, feat, "pdf")

# ===========================================================================
# 5. HTML WEBSITE PROJECTS (50 UNIQUE PROJECTS/PAGES ACROSS 15 CATEGORIES)
# ===========================================================================
print("Generating 50 HTML website files & nested projects...")
html_shared_dir = SRC / "html" / "assets"
(html_shared_dir / "css").mkdir(parents=True, exist_ok=True)
(html_shared_dir / "js").mkdir(parents=True, exist_ok=True)
(html_shared_dir / "img").mkdir(parents=True, exist_ok=True)
(html_shared_dir / "fonts").mkdir(parents=True, exist_ok=True)
(SRC / "html" / "sub").mkdir(parents=True, exist_ok=True)

shutil.copyfile(str(PNG_PHOTO_A), str(html_shared_dir / "img" / "hero.png"))
shutil.copyfile(str(PNG_CHART_A), str(html_shared_dir / "img" / "chart.png"))
if PDF_CARLITO.exists():
    shutil.copyfile(str(PDF_CARLITO), str(html_shared_dir / "fonts" / "Carlito.ttf"))

(html_shared_dir / "css" / "site.css").write_text("""
:root { --bg:#0f172a; --card:#ffffff; --accent:#2563eb; }
body { font-family: system-ui, -apple-system, sans-serif; margin:0; padding:24px; background:#f1f5f9; color:#0f172a; }
.pp-card { background:#fff; border-radius:14px; padding:20px; box-shadow:0 4px 18px rgba(15,23,42,.08); max-width:960px; margin:0 auto; }
.nav { display:flex; gap:12px; background:#1e293b; color:#fff; padding:12px 18px; border-radius:10px; margin-bottom:18px; }
.nav a { color:#93c5fd; text-decoration:none; font-weight:700; }
.grid2 { display:grid; grid-template-columns:repeat(2,1fr); gap:16px; }
@media (max-width:640px) { .grid2 { grid-template-columns:1fr; } }
table.styled { width:100%; border-collapse:collapse; margin-top:12px; }
table.styled th, table.styled td { border:1px solid #cbd5e1; padding:8px 10px; text-align:left; }
table.styled th { background:#1e3a8a; color:#fff; }
""", encoding="utf-8")

(html_shared_dir / "js" / "app.js").write_text("""
window.addEventListener('DOMContentLoaded', () => {
  const el = document.getElementById('js-status');
  if (el) el.textContent = 'Interactive JS Loaded OK (' + (el.dataset.tag || 'ready') + ')';
  const btn = document.getElementById('js-toggle');
  if (btn) btn.addEventListener('click', () => {
    const out = document.getElementById('js-out');
    if (out) out.textContent = 'Clicked State Active';
  });
});
""", encoding="utf-8")

(SRC / "html" / "sub" / "page2.html").write_text("""<!DOCTYPE html><html><head><meta charset="utf-8"><title>Linked Subpage</title>
<link rel="stylesheet" href="../assets/css/site.css"></head><body>
<div class="pp-card"><nav class="nav"><a href="../html_14_complex.html">Back to Main Portal</a></nav>
<h1>Subfolder Linked Page Loaded</h1><img src="../assets/img/chart.png" style="max-width:100%;border-radius:8px" alt="Chart">
</div></body></html>""", encoding="utf-8")

html_specs = [
    ("simple", "Basic semantic HTML5 page"),
    ("simple", "External stylesheet assets/css/site.css"),
    ("simple", "Internal &lt;style&gt; CSS rules"),
    ("intermediate", "Interactive JavaScript DOM & event handler"),
    ("intermediate", "Responsive mobile CSS Grid media query"),
    ("intermediate", "Desktop wide 3-column dashboard layout"),
    ("intermediate", "CSS background-image & gradient backdrop"),
    ("intermediate", "Local relative image resources (assets/img)"),
    ("complex", "Local @font-face custom TTF typography"),
    ("complex", "Inline & Vector SVG diagram graphics"),
    ("intermediate", "Styled data table + zebra striping"),
    ("intermediate", "Interactive HTML form controls"),
    ("intermediate", "Top navigation bar & anchor sections"),
    ("complex", "Multi-page linked navigation to sub/page2.html"),
    ("advanced", "Complete nested frontend portal (CSS+JS+Img+Font+SVG+Missing404 graceful)"),
]

for idx in range(1, 51):
    comp, feat = html_specs[idx - 1] if idx <= 15 else (("intermediate" if idx < 28 else ("complex" if idx < 41 else "advanced")), f"Rich HTML5 showcase #{idx}")
    fname = f"html_{idx:02d}_{comp}.html"
    head_extra = '<link rel="stylesheet" href="assets/css/site.css">' if idx in (2, 13, 14, 15) or idx >= 20 else ""
    style_extra = """
    <style>
      @font-face { font-family:'CarlitoLocal'; src:url('assets/fonts/Carlito.ttf') format('truetype'); }
      .hero-bg { background: linear-gradient(135deg,#1d4ed8,#0f172a); color:#fff; padding:24px; border-radius:12px; }
      .bg-img { background: url('assets/img/hero.png') center/cover no-repeat; min-height:140px; border-radius:10px; padding:18px; color:#fff; text-shadow:0 1px 4px #000; }
    </style>""" if idx in (3, 7, 9, 15) or idx >= 16 else ""
    js_inc = '<script src="assets/js/app.js"></script>' if idx in (4, 15) or idx % 3 == 0 else ""
    body = f"""<div class="pp-card">
      <div class="hero-bg"><h1>HTML Project #{idx:02d}: {feat}</h1><p id="js-status" data-tag="site-{idx}">Static fallback text</p></div>"""
    if idx in (5, 6, 15) or idx >= 25:
        body += f'<div class="grid2" style="margin-top:14px"><div><h3>Panel A (#{idx})</h3><p>Responsive layout column one.</p></div><div><h3>Panel B</h3><p>Responsive layout column two.</p></div></div>'
    if idx in (7, 8, 15) or idx % 4 == 0:
        body += '<div class="bg-img" style="margin-top:12px"><h2>Layered Headline Over Background Image</h2></div><img src="assets/img/chart.png" style="max-width:300px;margin-top:12px;border-radius:8px" alt="Relative Asset">'
    if idx in (9, 15):
        body += '<p style="font-family:CarlitoLocal,sans-serif;font-size:18px;margin-top:12px">Rendered with local bundled @font-face TTF font!</p>'
    if idx in (10, 15) or idx % 5 == 0:
        body += f'<svg width="240" height="72" viewBox="0 0 240 72" style="margin-top:10px"><rect width="240" height="72" rx="10" fill="#dbeafe"/><circle cx="38" cy="36" r="22" fill="#2563eb"/><text x="72" y="42" font-size="16" font-weight="bold" fill="#1e3a8a">SVG Vector #{idx}</text></svg>'
    if idx in (11, 15) or idx % 2 == 0:
        body += f'<table class="styled"><tr><th>Module</th><th>Score</th><th>Owner</th></tr><tr><td>Engine-{idx}</td><td>99.{idx%9}%</td><td>PixelPage</td></tr></table>'
    if idx in (12, 15):
        body += '<form style="margin-top:12px"><input type="text" value="Sample Input" style="padding:6px"> <button id="js-toggle" type="button">Action</button> <span id="js-out"></span></form>'
    if idx in (13, 14, 15):
        body += '<nav class="nav" style="margin-top:12px"><a href="sub/page2.html">Open Linked Subpage</a></nav>'
    if idx == 15:
        body += '<img src="assets/img/does_not_exist.png" alt="Graceful missing resource test" style="display:inline-block;margin-top:8px">'
    body += "</div>"
    html_doc = f'<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>HTML QA #{idx:02d}</title>{head_extra}{style_extra}</head><body>{body}{js_inc}</body></html>'
    (SRC / "html" / fname).write_text(html_doc, encoding="utf-8")
    record("html", f"html/{fname}", comp, feat, "html")

# ===========================================================================
# 6. ADDITIONAL 50-FILE SETS: SVG (50), TXT (50), RTF (50), MD (50), CSV (50), IMAGES (50)
# ===========================================================================
print("Generating 50 SVG, 50 TXT, 50 RTF, 50 MD, 50 CSV, 50 Images...")
for idx in range(1, 51):
    comp = "simple" if idx <= 10 else ("intermediate" if idx <= 25 else ("complex" if idx <= 40 else "advanced"))
    # SVG
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" width="600" height="360" viewBox="0 0 600 360">
      <defs><linearGradient id="g{idx}" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1d4ed8"/><stop offset="100%" stop-color="#0ea5e9"/></linearGradient></defs>
      <rect width="600" height="360" rx="16" fill="#f8fafc"/>
      <rect x="24" y="24" width="552" height="72" rx="10" fill="url(#g{idx})"/>
      <text x="44" y="68" font-family="Arial,sans-serif" font-size="24" font-weight="bold" fill="#ffffff">Vector Blueprint #{idx:02d}</text>
      <circle cx="{120 + (idx*7)%200}" cy="220" r="64" fill="#dbeafe" stroke="#2563eb" stroke-width="4"/>
      <path d="M 280 280 C 340 {140+idx%60}, 430 {290-idx%50}, 540 170" fill="none" stroke="#dc2626" stroke-width="5"/>
    </svg>'''
    (SRC / "svg" / f"svg_{idx:02d}_{comp}.svg").write_text(svg, encoding="utf-8")
    record("svg", f"svg/svg_{idx:02d}_{comp}.svg", comp, f"SVG vector scene #{idx}", "svg")

    # TXT
    txt = f"PIXELPAGE PLAIN TEXT DOCUMENT #{idx:02d}\n{'='*42}\n\n" + "\n\n".join(
        [f"Paragraph {p}: Offline text rendering & TXT->PDF pagination sample #{idx}-{p} with wrapped sentences verifying margins and monospace layout." for p in range(1, 5 + (idx % 6))]
    )
    (SRC / "txt" / f"txt_{idx:02d}_{comp}.txt").write_text(txt, encoding="utf-8")
    record("txt", f"txt/txt_{idx:02d}_{comp}.txt", comp, f"Plain text document #{idx}", "txt")

    # RTF
    rtf = (r"{\rtf1\ansi\deff0{\fonttbl{\f0 Arial;}{\f1 Times New Roman;}}"
           r"{\colortbl;\red30\green58\blue138;\red220\green38\blue38;}"
           rf"\f0\fs32\b\cf1 RTF Specification Document #{idx:02d}\b0\fs22\cf0\par "
           rf"\f1\i Emphasized paragraph\i0  for RTF fixture #{idx} validating control words, escapes (\u8364? 99), and PDF conversion.\par "
           + r"\par ".join([rf"Line {k}: Verified offline RTF stream parsing and layout engine case #{idx}." for k in range(1, 5 + (idx % 4))]) + r"}")
    (SRC / "rtf" / f"rtf_{idx:02d}_{comp}.rtf").write_text(rtf, encoding="ascii")
    record("rtf", f"rtf/rtf_{idx:02d}_{comp}.rtf", comp, f"RTF rich document #{idx}", "rtf")

    # MD
    md = f"# Markdown Release Note #{idx:02d}\n\n## Overview\nVerification document **#{idx}** with *formatting*, `inline_code`, and tables.\n\n- Check item A ({idx}.1)\n- Check item B ({idx}.2)\n\n| Metric | Value |\n|---|---|\n| Accuracy | {95 + idx % 5}% |\n| Throughput | {100 + idx * 3} ms |\n"
    (SRC / "md" / f"md_{idx:02d}_{comp}.md").write_text(md, encoding="utf-8")
    record("md", f"md/md_{idx:02d}_{comp}.md", comp, f"Markdown specification #{idx}", "md")

    # CSV
    csv_lines = ["ID,Account,Department,Amount,Notes"] + [
        f'{r},"Client {idx}-{r}",{"Fin" if r%2 else "Eng"},{(r*145.5+idx):.2f},"Line, with comma {r}"'
        for r in range(1, 14 + (idx % 20))
    ]
    (SRC / "csv" / f"csv_{idx:02d}_{comp}.csv").write_text("\n".join(csv_lines), encoding="utf-8")
    record("csv", f"csv/csv_{idx:02d}_{comp}.csv", comp, f"CSV dataset #{idx}", "csv")

    # Images (PNG/JPG/WEBP/BMP/GIF)
    fmt = ["png", "jpg", "webp", "bmp", "gif"][(idx - 1) % 5]
    im = Image.new("RGB", (400 + (idx % 5) * 40, 260 + (idx % 4) * 30), (245, 248, 255))
    dr = ImageDraw.Draw(im)
    dr.rectangle((16, 16, im.width - 16, im.height - 16), fill=(30 + (idx * 7) % 180, 90 + (idx * 11) % 130, 210), outline=(15, 23, 42), width=4)
    dr.ellipse((im.width // 3, im.height // 4, im.width * 2 // 3, im.height * 3 // 4), fill=(250, 204, 21))
    dr.text((36, 36), f"IMG-{idx:02d} ({fmt.upper()})", fill=(255, 255, 255))
    inm = f"img_{idx:02d}_{comp}.{fmt}"
    im.save(str(SRC / "images" / inm))
    record("images", f"images/{inm}", comp, f"Image raster ({fmt}) #{idx}", fmt)

# ===========================================================================
# 7. OTHER PHASE 2F SUPPORTED/REPRESENTATIVE FORMATS (ODT, ODP, EPUB, CBZ, XPS, XML, JSON)
# ===========================================================================
print("Generating ODT, ODP, EPUB, CBZ, XPS, XML, JSON files...")
from odf.opendocument import OpenDocumentText, OpenDocumentPresentation
from odf.draw import Page as OdfPage, Frame as OdfFrame, TextBox as OdfTextBox
from odf.text import H as OdfH

from odf.style import PageLayout, PageLayoutProperties, MasterPage
for oi in range(1, 5):
    # ODT
    odt = OpenDocumentText()
    odt.text.addElement(OdfH(outlinelevel=1, text=f"OpenDocument Text #{oi}"))
    odt.text.addElement(OdfP(text=f"ODT body paragraph #{oi}: formatted OpenDocument Text fixture for PixelPage."))
    odt.save(str(SRC / "other" / f"doc_{oi:02d}.odt"))
    record("other", f"other/doc_{oi:02d}.odt", "intermediate", f"ODT document #{oi}", "odt")

    # ODP
    odp = OpenDocumentPresentation()
    pl = PageLayout(name="PM1"); pl.addElement(PageLayoutProperties(pagewidth="28cm", pageheight="15.75cm"))
    odp.automaticstyles.addElement(pl)
    mp = MasterPage(name="Default", pagelayoutname=pl); odp.masterstyles.addElement(mp)
    pg = OdfPage(name=f"Slide{oi}", masterpagename=mp)
    fr = OdfFrame(width="20cm", height="4cm", x="2cm", y="2cm")
    tb = OdfTextBox(); tb.addElement(OdfP(text=f"ODP Slide Title #{oi}"))
    fr.addElement(tb); pg.addElement(fr); odp.presentation.addElement(pg)
    odp.save(str(SRC / "other" / f"deck_{oi:02d}.odp"))
    record("other", f"other/deck_{oi:02d}.odp", "intermediate", f"ODP presentation #{oi}", "odp")

    # EPUB
    bk = epub.EpubBook(); bk.set_identifier(f"pp-epub-{oi}"); bk.set_title(f"PixelPage eBook #{oi}"); bk.set_language("en")
    c1 = epub.EpubHtml(title=f"Chapter 1 (#{oi})", file_name="chap_01.xhtml", lang="en")
    c1.content = f"<h1>Chapter 1 — Book {oi}</h1><p>Valid EPUB chapter text for offline reader verification.</p>"
    bk.add_item(c1); bk.toc = (c1,); bk.spine = ["nav", c1]; bk.add_item(epub.EpubNcx()); bk.add_item(epub.EpubNav())
    epub.write_epub(str(SRC / "other" / f"book_{oi:02d}.epub"), bk, {})
    record("other", f"other/book_{oi:02d}.epub", "intermediate", f"EPUB eBook #{oi}", "epub")

for ci in range(1, 4):
    # CBZ (ZIP of images)
    with zipfile.ZipFile(SRC / "other" / f"comic_{ci:02d}.cbz", "w") as zf:
        for pi in range(1, 4):
            zf.write(str(PNG_PHOTO_A if pi % 2 else PNG_CHART_A), arcname=f"page_{pi:02d}.png")
    record("other", f"other/comic_{ci:02d}.cbz", "intermediate", f"CBZ comic archive #{ci}", "cbz")

    # XPS (ZIP FixedDocumentSequence + FixedPage XAML)
    with zipfile.ZipFile(SRC / "other" / f"fixed_{ci:02d}.xps", "w") as zf:
        zf.writestr("[Content_Types].xml", '<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="fpage" ContentType="application/vnd.ms-package.xps-fixedpage+xml"/></Types>')
        zf.writestr("FixedDocumentSequence.fdseq", '<FixedDocumentSequence xmlns="http://schemas.microsoft.com/xps/2005/06"><DocumentReference Source="/Documents/1/FixedDocument.fdoc"/></FixedDocumentSequence>')
        zf.writestr("Documents/1/FixedDocument.fdoc", '<FixedDocument xmlns="http://schemas.microsoft.com/xps/2005/06"><PageContent Source="/Documents/1/Pages/1.fpage"/></FixedDocument>')
        zf.writestr("Documents/1/Pages/1.fpage", f'<FixedPage Width="793.76" Height="1122.56" xmlns="http://schemas.microsoft.com/xps/2005/06" xml:lang="en-US"><Glyphs Fill="#FF0F172A" FontRenderingEmSize="18" OriginX="60" OriginY="80" UnicodeString="XPS Document Fixture #{ci}"/></FixedPage>')
    record("other", f"other/fixed_{ci:02d}.xps", "intermediate", f"XPS fixed document #{ci}", "xps")

    # XML & JSON
    (SRC / "other" / f"data_{ci:02d}.xml").write_text(f'<?xml version="1.0" encoding="UTF-8"?><report id="{ci}"><title>XML Fixture {ci}</title><status>VALID</status></report>', encoding="utf-8")
    record("other", f"other/data_{ci:02d}.xml", "simple", f"Structured XML #{ci}", "xml")
    (SRC / "other" / f"config_{ci:02d}.json").write_text(json.dumps({"id": ci, "engine": "PixelPage", "verified": True, "metrics": [10 * ci, 20 * ci]}, indent=2), encoding="utf-8")
    record("other", f"other/config_{ci:02d}.json", "simple", f"Structured JSON #{ci}", "json")

(MANIFESTS / "corpus_manifest.json").write_text(json.dumps({
    "total_files": len(manifest),
    "by_category": {k: len([m for m in manifest if m["category"] == k]) for k in sorted(set(m["category"] for m in manifest))},
    "items": manifest
}, indent=2), encoding="utf-8")

print(f"DONE! Generated {len(manifest)} unique valid files across categories:")
for k in sorted(set(m["category"] for m in manifest)):
    print(f"  {k}: {len([m for m in manifest if m['category'] == k])}")
