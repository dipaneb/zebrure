"""Recrée `cas/` : les fichiers que les gens déposent vraiment, en version fictive.

Chaque page porte quatre repères : rouge en haut à gauche, vert en haut à droite,
bleu en bas à gauche, jaune en bas à droite. Un test qui les retrouve prouve que
la page est entière et dans le bon sens.

Demande reportlab, pypdf, Pillow et pillow-heif.
"""
import io
from pathlib import Path

import pillow_heif
from PIL import Image, ImageDraw
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject, DictionaryObject, FloatObject, NameObject, RectangleObject, TextStringObject,
)
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

pillow_heif.register_heif_opener()
OUT = Path(__file__).parent / "cas"
OUT.mkdir(exist_ok=True)
RED, GREEN, BLUE, YELLOW = "#e00000", "#00a000", "#0000e0", "#f0d000"


def photo(w=600, h=400) -> Image.Image:
    img = Image.new("RGB", (w, h), "#e6e6e6")
    d = ImageDraw.Draw(img)
    m = min(w, h) // 4
    d.rectangle((0, 0, m, m), fill=RED)
    d.rectangle((w - m, 0, w, m), fill=GREEN)
    d.rectangle((0, h - m, m, h), fill=BLUE)
    d.rectangle((w - m, h - m, w, h), fill=YELLOW)
    d.text((w // 2, h // 2), "SPECIMEN", fill="#111111", font_size=m // 2, anchor="mm")
    return img


def marks(c, w, h, x=0, y=0):
    m = min(w, h) / 6
    for color, px, py in ((RED, 0, h - m), (GREEN, w - m, h - m), (BLUE, 0, 0), (YELLOW, w - m, 0)):
        c.setFillColor(color)
        c.rect(x + px, y + py, m, m, stroke=0, fill=1)
    c.setFillColor("#111111")
    c.setFont("Helvetica", m / 3)
    c.drawCentredString(x + w / 2, y + h / 2, "SPECIMEN")


def pdf(draw) -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, invariant=1)
    draw(c)
    c.save()
    return buf.getvalue()


def pages(*sizes):
    def draw(c):
        for w, h in sizes:
            c.setPageSize((w, h))
            marks(c, w, h)
            c.showPage()
    return pdf(draw)


def rewrite(data, change) -> bytes:
    writer = PdfWriter(clone_from=PdfReader(io.BytesIO(data)))
    change(writer)
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def save(name, data):
    (OUT / name).write_bytes(data)


def encoded(img, fmt, **options) -> bytes:
    buf = io.BytesIO()
    img.save(buf, fmt, **options)
    return buf.getvalue()


A4, CARD = (595.28, 841.89), (243, 153)

# PDF
save("formats-melanges.pdf", pages(A4, A4[::-1], (841.89, 1190.55), CARD, (612, 792)))
save("page-geante.pdf", pages((3000, 5000)))


def crop(w):
    for p in w.pages:
        p.cropbox = RectangleObject((100, 200, 400, 600))


def cropped(c):
    c.setPageSize(A4)
    c.setFillColor("#ff00ff")
    c.rect(0, 0, *A4, stroke=0, fill=1)
    c.setFillColor("#ffffff")
    c.rect(100, 200, 300, 400, stroke=0, fill=1)
    marks(c, 300, 400, 100, 200)
    c.showPage()


save("recadre.pdf", rewrite(pdf(cropped), crop))


def scan(image_bytes):
    def draw(c):
        c.setPageSize(A4)
        c.drawImage(ImageReader(io.BytesIO(image_bytes)), 0, 0, *A4)
        c.showPage()
    return pdf(draw)


save("scan-jpeg.pdf", scan(encoded(photo(595, 842), "JPEG", quality=70)))
save("scan-cmjn.pdf", scan(encoded(photo(595, 842).convert("CMYK"), "JPEG", quality=80)))
fax = photo(620, 877).convert("L").point(lambda v: 255 if v > 200 else 0).convert("1")
save("scan-fax-g4.pdf", encoded(fax, "PDF", resolution=75))


def raw_image_pdf(img, filter_name, data):
    """PDF minimal dont la page est une seule image, avec le filtre demandé."""
    objects = [
        b"<</Type/Catalog/Pages 2 0 R>>",
        b"<</Type/Pages/Kids[3 0 R]/Count 1>>",
        b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 5 0 R/Resources<</XObject<</I 4 0 R>>>>>>",
        b"<</Type/XObject/Subtype/Image/Width %d/Height %d/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/%s/Length %d>>stream\n"
        % (*img.size, filter_name, len(data)) + data + b"\nendstream",
        b"<</Length 32>>stream\nq 595 0 0 842 0 0 cm /I Do Q    \nendstream",
    ]
    out, offsets = b"%PDF-1.7\n", []
    for i, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += b"%d 0 obj" % i + body + b"endobj\n"
    start = len(out)
    out += b"xref\n0 6\n0000000000 65535 f \n" + b"".join(b"%010d 00000 n \n" % o for o in offsets)
    return out + b"trailer<</Size 6/Root 1 0 R>>\nstartxref\n%d\n%%%%EOF" % start


page = photo(595, 842)
save("scan-jpeg2000.pdf", raw_image_pdf(page, b"JPXDecode", encoded(page, "JPEG2000", quality_layers=[40])))
save("image-abimee.pdf", raw_image_pdf(page, b"DCTDecode", b"ceci n'est pas un JPEG"))


def form(c):
    c.setPageSize(A4)
    marks(c, *A4)
    c.acroForm.textfield(name="nom", value="CAMILLE", x=150, y=500, width=300, height=60, fontSize=40,
                         fillColor=None, borderWidth=0)
    c.showPage()


filled = pdf(form)
save("formulaire.pdf", filled)


def without_look(w):
    for annotation in w.pages[0]["/Annots"]:
        annotation.get_object().pop(NameObject("/AP"), None)


save("formulaire-sans-apparence.pdf", rewrite(filled, without_look))


def hidden_layer(w):
    """Un calque désactivé couvre la page de noir : il ne doit pas apparaître."""
    layer = w._add_object(DictionaryObject({
        NameObject("/Type"): NameObject("/OCG"), NameObject("/Name"): TextStringObject("Brouillon")}))
    w._root_object[NameObject("/OCProperties")] = DictionaryObject({
        NameObject("/OCGs"): ArrayObject([layer]),
        NameObject("/D"): DictionaryObject({NameObject("/OFF"): ArrayObject([layer])})})
    p = w.pages[0]
    p[NameObject("/Resources")].get_object()[NameObject("/Properties")] = DictionaryObject({NameObject("/L"): layer})
    content = p.get_contents()
    content.set_data(content.get_data() + b"\n/OC /L BDC 0 g 0 0 2000 2000 re f EMC")
    p[NameObject("/Contents")] = w._add_object(content)


save("calque-masque.pdf", rewrite(pages(A4), hidden_layer))
plain = pages(A4)
save("index-casse.pdf", plain.replace(b"startxref\n", b"startxref\n9"))
save("tronque.pdf", plain[: plain.rindex(b"xref")])
save("octets-avant.pdf", b"\r\nContent-Type: application/pdf\r\n\r\n" + plain)


def many(c):
    for _ in range(201):
        c.setPageSize(A4)
        c.showPage()


save("201-pages.pdf", pdf(many))

# Photos : chaque orientation EXIF, avec des pixels stockés de travers.
UNDO = {
    1: None, 2: Image.Transpose.FLIP_LEFT_RIGHT, 3: Image.Transpose.ROTATE_180,
    4: Image.Transpose.FLIP_TOP_BOTTOM, 5: Image.Transpose.TRANSPOSE, 6: Image.Transpose.ROTATE_90,
    7: Image.Transpose.TRANSVERSE, 8: Image.Transpose.ROTATE_270,
}
small = photo(300, 200)
for value, undo in UNDO.items():
    exif = Image.Exif()
    exif[0x0112] = value
    stored = small.transpose(undo) if undo is not None else small
    save(f"orientation-{value}.jpg", encoded(stored, "JPEG", quality=85, exif=exif))

phone = Image.Exif()
phone[0x010F], phone[0x0110], phone[0x0131] = "MarqueTest", "ModeleTest", "LogicielTest"
phone[0x0132], phone[0x013B], phone[0x0112] = "2026:12:29 10:00:00", "AUTEUR-SECRET", 6
gps = phone.get_ifd(0x8825)
gps[1], gps[2], gps[3], gps[4] = "N", (48.0, 53.0, 37.0), "E", (2.0, 17.0, 11.0)
save("telephone.jpg", encoded(photo().transpose(UNDO[6]), "JPEG", quality=85, exif=phone))
# En octets, l'orientation est aussi inscrite dans le conteneur, comme sur un iPhone.
save("iphone.heic", encoded(photo().transpose(UNDO[6]), "HEIF", quality=60, exif=phone.tobytes()))
save("gris.heic", encoded(photo().convert("L"), "HEIF", quality=60))
save("cmjn.jpg", encoded(photo().convert("CMYK"), "JPEG", quality=85))
save("gris.jpg", encoded(photo().convert("L"), "JPEG", quality=85))
save("progressif.jpg", encoded(photo(), "JPEG", quality=85, progressive=True))
save("16-bits.png", encoded(photo().convert("L").convert("I;16").point(lambda v: v * 257), "PNG"))
save("palette.png", encoded(photo().convert("P", palette=Image.Palette.ADAPTIVE), "PNG"))
save("noir-et-blanc.png", encoded(fax, "PNG"))
save("capture.gif", encoded(photo(), "GIF"))
save("capture.bmp", encoded(photo(150, 100), "BMP"))
save("scan.tiff", encoded(photo(), "TIFF", compression="tiff_lzw"))
save("scan-2-pages.tiff", encoded(photo(), "TIFF", compression="tiff_lzw", save_all=True, append_images=[photo()]))
save("photo.avif", encoded(photo(), "AVIF", quality=60))
save("minuscule.png", encoded(photo(12, 8), "PNG"))
save("bandeau.png", encoded(Image.new("RGB", (3000, 20), "white"), "PNG"))
