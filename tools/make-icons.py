"""Generate the PWA icons (run with the bundled Python, needs Pillow + numpy)."""

from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

OUT_DIR = Path(__file__).resolve().parent.parent / "icons"


def make_icon(size: int) -> Image.Image:
    scale = 4
    s = size * scale
    y, x = np.mgrid[0:s, 0:s]
    t = (x + y) / (2 * s)
    top = np.array([24, 42, 60], dtype=float)
    bottom = np.array([8, 13, 20], dtype=float)
    arr = (top[None, None, :] * (1 - t[..., None]) + bottom[None, None, :] * t[..., None]).astype(np.uint8)
    img = Image.fromarray(arr, "RGB").convert("RGBA")
    draw = ImageDraw.Draw(img, "RGBA")

    def p(xv: float, yv: float) -> tuple[float, float]:
        return (xv * s, yv * s)

    for gy in (0.74, 0.60, 0.46, 0.32):
        draw.line([p(0.14, gy), p(0.86, gy)], fill=(255, 255, 255, 20), width=max(1, int(0.007 * s)))

    candles = [
        (0.28, 0.56, 0.68, 0.52, 0.74, (255, 90, 95)),
        (0.42, 0.44, 0.57, 0.40, 0.62, (255, 90, 95)),
        (0.56, 0.50, 0.60, 0.46, 0.65, (47, 191, 113)),
        (0.70, 0.28, 0.44, 0.23, 0.50, (255, 90, 95)),
    ]
    for cx, body_top, body_bottom, wick_top, wick_bottom, color in candles:
        width = 0.09 * s
        x0 = cx * s - width / 2
        x1 = cx * s + width / 2
        draw.line([(cx * s, wick_top * s), (cx * s, wick_bottom * s)], fill=color, width=int(0.018 * s))
        draw.rounded_rectangle(
            [x0, body_top * s, x1, body_bottom * s],
            radius=width * 0.22,
            fill=color,
        )

    points = [p(0.18, 0.76), p(0.34, 0.62), p(0.48, 0.67), p(0.62, 0.46), p(0.82, 0.22)]
    draw.line(points, fill=(232, 180, 90, 235), width=int(0.02 * s), joint="curve")
    for px, py in points:
        radius = 0.022 * s
        draw.ellipse([px - radius, py - radius, px + radius, py + radius], fill=(232, 180, 90, 255))

    return img.resize((size, size), Image.LANCZOS).convert("RGB")


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for size in (180, 192, 512):
        make_icon(size).save(OUT_DIR / f"icon-{size}.png", optimize=True)
        print(f"wrote {OUT_DIR / f'icon-{size}.png'}")


if __name__ == "__main__":
    main()
