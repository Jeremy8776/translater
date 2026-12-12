"""Draw the app icon set into assets/.

The mark: two speech bubbles. The warm one holds a voice (the dot), in the other person's
colour. The purple one, in the app's colour, holds the same voice with sound arcs coming out.
One language goes in, another comes out.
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
LIFT = -5                        # the mark spans y -42 to 52, so lift it to centre it


class Pen:
    """Draws on a 100 unit grid centred on the square."""

    def __init__(self, size, extent):
        self.size = size
        self.big = size * SCALE
        self.unit = self.big * extent / 100
        self.image = Image.new("RGBA", (self.big, self.big), (0, 0, 0, 0))
        self.draw = ImageDraw.Draw(self.image)

    def point(self, x, y):
        return self.big / 2 + x * self.unit, self.big / 2 + (y + LIFT) * self.unit

    def dot(self, x, y, radius, colour):
        px, py = self.point(x, y)
        r = radius * self.unit
        self.draw.ellipse([px - r, py - r, px + r, py + r], fill=colour)

    def arc(self, x, y, radius, half_angle, width, colour):
        """An arc that opens to the right, with round ends."""
        px, py = self.point(x, y)
        outer = (radius + width / 2) * self.unit
        box = [px - outer, py - outer, px + outer, py + outer]
        self.draw.arc(box, -half_angle, half_angle, fill=colour, width=round(width * self.unit))
        for angle in (-half_angle, half_angle):
            a = math.radians(angle)
            self.dot(x + radius * math.cos(a), y + radius * math.sin(a), width / 2, colour)

    def bubble(self, box, corner, tail, colour, grow=0):
        """A rounded box with a tail. grow widens the box, for the gap behind the front bubble."""
        x0, y0, x1, y1 = box
        a, b = self.point(x0 - grow, y0 - grow), self.point(x1 + grow, y1 + grow)
        self.draw.rounded_rectangle([*a, *b], radius=(corner + grow) * self.unit, fill=colour)
        self.draw.polygon([self.point(x, y) for x, y in tail], fill=colour)

    def done(self):
        return self.image.resize((self.size, self.size), Image.LANCZOS)


def mark(size, extent, ground=BACKGROUND):
    """The mark on a transparent square. extent is the mark's width as a share of the square.

    ground is the colour seen through the cut-outs and the gap between the bubbles. It is
    painted, not erased, so the mark must sit on that colour.
    """
    pen = Pen(size, extent)
    front = (-14, -10, 46, 40)
    # The other person's bubble, at the back, with the voice in it.
    pen.bubble((-46, -42, 12, 8), 14, [(-36, 2), (-36, 24), (-16, 6)], WARM)
    pen.dot(-27, -22, 6, ground)
    # A gap, then the app's bubble in front.
    pen.bubble(front, 14, [(40, 30), (40, 60), (10, 40)], ground, grow=5)
    pen.bubble(front, 14, [(36, 34), (36, 52), (18, 38)], PURPLE)
    # The voice again, now with sound coming out.
    pen.dot(2, 15, 4.5, ground)
    for radius in (13, 24):
        pen.arc(2, 15, radius, 44, 5.5, ground)
    return pen.done()


def on_background(size, extent):
    image = Image.new("RGBA", (size, size), BACKGROUND + (255,))
    image.alpha_composite(mark(size, extent))
    return image.convert("RGB")


if __name__ == "__main__":
    on_background(1024, 0.60).save(ASSETS / "icon.png")
    # Android crops the adaptive foreground to its centre two thirds.
    mark(1024, 0.42).save(ASSETS / "adaptive-icon.png")
    mark(1024, 0.44).save(ASSETS / "splash-icon.png")
    on_background(48, 0.66).save(ASSETS / "favicon.png")
    print("icons written to", ASSETS)
