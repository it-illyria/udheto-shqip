"""Generate the branded, logo-embedded QR code for assets/qr-download.png.

Re-run this after changing the target URL, brand color, or app icon:
    python scripts/generate_qr.py
"""
import os
import qrcode
from qrcode.image.styledpil import StyledPilImage
from qrcode.image.styles.moduledrawers import RoundedModuleDrawer
from qrcode.image.styles.colormasks import SolidFillColorMask
from PIL import Image, ImageDraw, ImageFilter

URL = "https://udheto-shqip.vercel.app/get"
BRAND_COLOR = (13, 122, 122)  # #0d7a7a
LOGO_PATH = "assets/icon.png"


def build_qr_image(box_size=20, border=4):
    """Return a PIL Image of the branded, logo-embedded QR code."""
    qr = qrcode.QRCode(
        error_correction=qrcode.constants.ERROR_CORRECT_H,
        box_size=box_size,
        border=border,
    )
    qr.add_data(URL)
    qr.make(fit=True)

    # Build a circular white-backed logo so it sits cleanly on the QR modules.
    logo = Image.open(LOGO_PATH).convert("RGBA")
    size = 280
    logo = logo.resize((size, size), Image.LANCZOS)
    pad = 22          # white breathing room between logo and ring
    ring = 10         # brand-color ring width
    shadow_margin = 24
    disc_size = size + pad * 2               # white disc holding the logo
    canvas_size = disc_size + ring * 2 + shadow_margin * 2

    canvas = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 0))

    # Soft drop shadow, so the badge reads as sitting above the QR rather
    # than pasted flat onto it.
    shadow = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 0))
    shadow_r = disc_size // 2 + ring
    cx = cy = canvas_size // 2
    ImageDraw.Draw(shadow).ellipse(
        (cx - shadow_r, cy - shadow_r + 6, cx + shadow_r, cy + shadow_r + 6),
        fill=(0, 0, 0, 90),
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(shadow_margin / 2.5))
    canvas.alpha_composite(shadow)

    # Brand-color ring so the badge echoes the QR's own color instead of
    # sitting on it as a foreign white square.
    ring_r = disc_size // 2 + ring
    ImageDraw.Draw(canvas).ellipse(
        (cx - ring_r, cy - ring_r, cx + ring_r, cy + ring_r), fill=BRAND_COLOR + (255,)
    )

    # White disc + logo, clipped to a circle at the end so the icon's square
    # corners never poke out past the round edge.
    disc_r = disc_size // 2
    badge = Image.new("RGBA", (disc_size, disc_size), (255, 255, 255, 255))
    badge.paste(logo, (pad, pad), logo)
    mask = Image.new("L", (disc_size, disc_size), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, disc_size, disc_size), fill=255)
    badge.putalpha(mask)
    canvas.alpha_composite(badge, (cx - disc_r, cy - disc_r))

    badge_path = "assets/_qr_logo_tmp.png"
    canvas.save(badge_path)

    img = qr.make_image(
        image_factory=StyledPilImage,
        module_drawer=RoundedModuleDrawer(),
        color_mask=SolidFillColorMask(front_color=BRAND_COLOR, back_color=(255, 255, 255)),
        embeded_image_path=badge_path,
    ).convert("RGBA")

    os.remove(badge_path)
    return img


if __name__ == "__main__":
    out_path = "assets/qr-download.png"
    img = build_qr_image()
    img.save(out_path)
    print(f"saved {out_path} ({img.size[0]}x{img.size[1]}px)")
