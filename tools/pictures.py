"""Second half of tools/pictures.mjs: draws the pointer, then makes the animation and the side-by-side pictures."""
import json, subprocess, sys
from pathlib import Path
from PIL import Image, ImageDraw

frames, out = Path(sys.argv[1]), Path(sys.argv[2])
film = json.loads((frames / "film.json").read_text())
WIDTH = 960
ARROW = [(0, 0), (0, 17), (4, 13.2), (6.8, 19.4), (9.8, 18), (7, 12), (12.4, 12)]

def small(path, width):
    image = Image.open(path).convert("RGB")
    return image.resize((width, round(image.height * width / image.width)), Image.LANCZOS)

listing = []
for shot in film:
    full = Image.open(frames / shot["file"]).convert("RGB")
    scale = full.width / 1440  # the window width pictures.mjs asks for
    x, y = (v * scale for v in shot["at"])
    k = scale * 1.5
    draw = ImageDraw.Draw(full)
    points = [(x + a * k, y + b * k) for a, b in ARROW]
    draw.polygon(points, fill="#111")
    draw.line(points + points[:2], fill="white", width=round(2.2 * scale), joint="curve")
    name = frames / f"f{shot['file']}"
    full.resize((WIDTH, round(full.height * WIDTH / full.width)), Image.LANCZOS).save(name)
    listing += [f"file '{name}'", f"duration {shot['ms'] / 1000}"]
(frames / "list.txt").write_text("\n".join(listing + [f"file '{name}'"]))
subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(frames / "list.txt"), "-vf",
    "split[a][b];[a]palettegen=max_colors=200:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle", "-fps_mode", "vfr", str(out / "respray.gif")], check=True)

for name in ("before", "after", "zap"):
    small(out / f"{name}.png", 1440).save(out / f"{name}.png", optimize=True)
print({p.name: f"{p.stat().st_size // 1024} KB" for p in sorted(out.iterdir())}, len(film), "frames")
