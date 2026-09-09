"""Generate a print-ready sticker with the QR code plus a call-to-action
caption, since a bare QR code with no context tends to get ignored.

Re-run after changing the QR, brand color, or wording:
    python scripts/generate_sticker.py
"""
from PIL import Image, ImageDraw, ImageFont
from generate_qr import build_qr_image, BRAND_COLOR

OUT_PATH = "assets/qr-sticker.png"
TEXT_DARK = (22, 33, 31)      # matches --text in style.css
TEXT_MUTED = (85, 98, 95)     # matches --text-muted in style.css

WIDTH = 1200
MARGIN = 90
QR_SIZE = 820

FONT_BOLD = "C:/Windows/Fonts/segoeuib.ttf"
FONT_REGULAR = "C:/Windows/Fonts/segoeui.ttf"


def centered_text(draw, y, text, font, fill):
    bbox = draw.textbbox((0, 0), text, font=font)
    w = bbox[2] - bbox[0]
    draw.text(((WIDTH - w) / 2, y), text, font=font, fill=fill)
    return bbox[3] - bbox[1]


def build_sticker():
    qr = build_qr_image(box_size=20, border=2)
    qr = qr.resize((QR_SIZE, QR_SIZE), Image.LANCZOS)

    title_font = ImageFont.truetype(FONT_BOLD, 56)
    caption_font = ImageFont.truetype(FONT_BOLD, 64)
    sub_font = ImageFont.truetype(FONT_REGULAR, 38)

    height = MARGIN + 70 + 40 + QR_SIZE + 40 + 80 + 50 + MARGIN
    canvas = Image.new("RGBA", (WIDTH, height), (255, 255, 255, 255))
    draw = ImageDraw.Draw(canvas)

    y = MARGIN
    y += centered_text(draw, y, "Udhëto Shqip", title_font, BRAND_COLOR) + 40

    qr_x = (WIDTH - QR_SIZE) // 2
    canvas.alpha_composite(qr, (qr_x, y))
    y += QR_SIZE + 40

    y += centered_text(draw, y, "Shkarkojeni këtu", caption_font, TEXT_DARK) + 15
    centered_text(draw, y, "Scan to download", sub_font, TEXT_MUTED)

    canvas.save(OUT_PATH)
    print(f"saved {OUT_PATH} ({canvas.size[0]}x{canvas.size[1]}px)")


if __name__ == "__main__":
    build_sticker()
