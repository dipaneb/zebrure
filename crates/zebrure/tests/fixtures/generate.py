"""Recrée les documents de test, entièrement fictifs. Demande reportlab, pypdf et Pillow."""
import io
from pathlib import Path

from PIL import Image, ImageDraw
from pypdf import PdfReader, PdfWriter
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

OUT = Path(__file__).parent


def payslip() -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4, invariant=1)
    c.setTitle("TITRE-SECRET")
    c.setAuthor("AUTEUR-SECRET")
    w, h = A4
    for page in (1, 2):
        c.setFillGray(0)
        c.setFont("Helvetica-Bold", 20)
        c.drawString(56, h - 80, "Bulletin de paie (exemple)")
        c.setFont("Helvetica", 11)
        c.drawString(56, h - 104, f"Camille Exemple, 1 rue du Test, 00000 Fictive. Page {page} sur 2")
        for i in range(24):
            y = h - 150 - i * 22
            if i % 2 == 0:
                c.setFillGray(0.94)
                c.rect(50, y - 6, w - 100, 22, stroke=0, fill=1)
            c.setFillGray(0.1)
            c.drawString(56, y, f"Ligne {i + 1}")
            c.drawRightString(w - 56, y, f"{(i + 3) * 37.5:.2f} EUR")
        c.showPage()
    c.save()
    return buf.getvalue()


def rewrite(data: bytes, change) -> bytes:
    writer = PdfWriter(clone_from=PdfReader(io.BytesIO(data)))
    change(writer)
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def card() -> Image.Image:
    img = Image.new("RGB", (900, 570), "#dfe7ef")
    d = ImageDraw.Draw(img)
    d.rectangle((40, 130, 290, 470), fill="#20262e")
    d.text((330, 60), "CARTE FICTIVE", fill="#111111", font_size=52)
    for i, line in enumerate(("Nom : EXEMPLE", "Prénom : Camille", "N° 000 000 000")):
        d.text((330, 170 + i * 80), line, fill="#111111", font_size=40)
    d.rectangle((0, 0, 60, 60), fill="#ff0000")
    return img


pdf = payslip()
(OUT / "bulletin.pdf").write_bytes(pdf)
(OUT / "tourne.pdf").write_bytes(rewrite(pdf, lambda w: [p.rotate(90) for p in w.pages]))
(OUT / "protege.pdf").write_bytes(rewrite(pdf, lambda w: w.encrypt("motdepasse", algorithm="AES-256")))
(OUT / "restreint.pdf").write_bytes(
    rewrite(pdf, lambda w: w.encrypt("", owner_password="proprietaire", algorithm="AES-256"))
)

img = card()
exif = Image.Exif()
exif[0x0112] = 6  # à tourner d'un quart de tour horaire
exif[0x010E] = "DESCRIPTION-SECRETE"
img.save(OUT / "photo-couchee.jpg", quality=80, exif=exif)
clear = img.convert("RGBA")
clear.putpixel((899, 569), (0, 0, 0, 0))
clear.paste((0, 0, 0, 0), (800, 470, 900, 570))
clear.save(OUT / "transparent.png")
img.save(OUT / "carte.webp", quality=80)
