"""Generate a print-ready sticker variant that leads with a big feature photo
and a smaller QR code below it, as an alternative to the QR-first layout in
generate_sticker.py.

Re-run after changing the photo, QR, brand color, or wording:
    python scripts/generate_sticker_photo.py
"""
from PIL import Image, ImageDraw, ImageFont, ImageOps
from generate_qr import build_qr_image, BRAND_COLOR

OUT_PATH = "assets/qr-sticker-photo.png"
PHOTO_PATH = "assets/feature-graphic.png"
TEXT_DARK = (22, 33, 31)
TEXT_MUTED = (85, 98, 95)

WIDTH = 1200
MARGIN = 90
PHOTO_HEIGHT = 780
QR_SIZE = 340
CORNER_RADIUS = 36

FONT_BOLD = "C:/Windows/Fonts/segoeuib.ttf"
FONT_REGULAR = "C:/Windows/Fonts/segoeui.ttf"


def centered_text(draw, y, text, font, fill):
    bbox = draw.textbbox((0, 0), text, font=font)
    w = bbox[2] - bbox[0]
    draw.text(((WIDTH - w) / 2, y), text, font=font, fill=fill)
    return bbox[3] - bbox[1]


def rounded_photo(path, target_w, target_h, radius):
    img = ImageOps.fit(Image.open(path).convert("RGBA"), (target_w, target_h), Image.LANCZOS)
    mask = Image.new("L", (target_w, target_h), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, target_w, target_h), radius=radius, fill=255)
    img.putalpha(mask)
    return img


def build_sticker():
    title_font = ImageFont.truetype(FONT_BOLD, 56)
    caption_font = ImageFont.truetype(FONT_BOLD, 56)
    sub_font = ImageFont.truetype(FONT_REGULAR, 34)

    photo_w = WIDTH - MARGIN * 2
    photo = rounded_photo(PHOTO_PATH, photo_w, PHOTO_HEIGHT, CORNER_RADIUS)

    qr = build_qr_image(box_size=20, border=2)
    qr = qr.resize((QR_SIZE, QR_SIZE), Image.LANCZOS)

    height = MARGIN + 70 + 40 + PHOTO_HEIGHT + 50 + QR_SIZE + 40 + 70 + 45 + MARGIN
    canvas = Image.new("RGBA", (WIDTH, height), (255, 255, 255, 255))
    draw = ImageDraw.Draw(canvas)

    y = MARGIN
    y += centered_text(draw, y, "Udhëto Shqip", title_font, BRAND_COLOR) + 40

    canvas.alpha_composite(photo, (MARGIN, y))
    y += PHOTO_HEIGHT + 50

    qr_x = (WIDTH - QR_SIZE) // 2
    canvas.alpha_composite(qr, (qr_x, y))
    y += QR_SIZE + 40

    y += centered_text(draw, y, "Shkarkojeni këtu", caption_font, TEXT_DARK) + 15
    centered_text(draw, y, "Scan to download", sub_font, TEXT_MUTED)

    canvas.save(OUT_PATH)
    print(f"saved {OUT_PATH} ({canvas.size[0]}x{canvas.size[1]}px)")


if __name__ == "__main__":
    build_sticker()
