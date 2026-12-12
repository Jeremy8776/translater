"""Draw the app icon set into assets/.

The mark: a voice (the dot) and three sound arcs that change colour as they travel, from the
other person's warm colour to the app's purple. One voice goes in, another comes out.
Colours are the dark theme's tokens in src/theme/theme.ts. Needs Pillow.

Usage: python scripts/make-icons.py
"""
import math
from pathlib import Path
from PIL import Image, ImageDraw

ASSETS = Path(__file__).resolve().parent.parent / "assets"
BACKGROUND = (24, 23, 28)        # surface, dark
WARM = (255, 184, 120)           # counterpart, dark
PURPLE = (185, 155, 255)         # accent, dark
SCALE = 4                        # supersampling for smooth edges


def mix(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def mark(size, extent):
    """The mark on a transparent square. extent is the mark's width as a share of the square."""
    big = size * SCALE
    image = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    unit = big * extent / 100          # the mark is designed on a 100 unit grid
    stroke = 11 * unit
    radii = [30 * unit, 54 * unit, 78 * unit]
    # The dot sits left of centre so the dot and arcs together are centred.
    width = radii[-1] + stroke / 2 + 9 * unit
    cx, cy = big / 2 - width / 2 + 9 * unit, big / 2
    dot = 9 * unit
    draw.ellipse([cx - dot, cy - dot, cx + dot, cy + dot], fill=WARM)
    for index, radius in enumerate(radii):
        colour = mix(WARM, PURPLE, (index + 1) / len(radii))
        box = [cx - radius, cy - radius, cx + radius, cy + radius]
        draw.arc(box, -48, 48, fill=colour, width=round(stroke))
        # Round the arc's ends.
        for angle in (-48, 48):
            mid = radius - stroke / 2
            x = cx + mid * math.cos(math.radians(angle))
            y = cy + mid * math.sin(math.radians(angle))
            draw.ellipse([x - stroke / 2, y - stroke / 2, x + stroke / 2, y + stroke / 2], fill=colour)
    return image.resize((size, size), Image.LANCZOS)


def on_background(size, extent):
    image = Image.new("RGBA", (size, size), BACKGROUND + (255,))
    image.alpha_composite(mark(size, extent))
    return image.convert("RGB")


if __name__ == "__main__":
    on_background(1024, 0.56).save(ASSETS / "icon.png")
    # Android crops the adaptive foreground to its centre two thirds.
    mark(1024, 0.38).save(ASSETS / "adaptive-icon.png")
    mark(1024, 0.42).save(ASSETS / "splash-icon.png")
    on_background(48, 0.62).save(ASSETS / "favicon.png")
    print("icons written to", ASSETS)
