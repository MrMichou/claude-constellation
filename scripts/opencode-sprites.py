#!/usr/bin/env python3
"""Draws the opencode mascot's sprite strips: a little terminal-window bot (title bar, eyes, a
">_" prompt for a mouth, an antenna, two legs), original pixel art for this project.

Writes awesome/claude_constellation/frames/opencode/<emote>.png, one horizontal strip of square
cells per emote, and adds their frame counts to frames/sprites.json. render.lua shows these for
opencode sessions where Claude Code ones get Clawd (see OPENCODE_EMOTE there).

Usage: python3 scripts/opencode-sprites.py   (needs Pillow)
"""
import json
import math
import os

from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "awesome", "claude_constellation", "frames")
OUT = os.path.join(ROOT, "opencode")
CELL = 40   # art pixels per cell side
SCALE = 3   # output pixels per art pixel (cells are 120px, like the Clawd strips)

# Palette (RGBA).
FRAME = (200, 208, 230, 255)    # window border
BAR = (150, 160, 190, 255)      # title bar
SCREEN = (26, 27, 38, 255)
DIM_SCREEN = (20, 21, 30, 255)
EYE = (125, 207, 255, 255)
PROMPT = (158, 206, 106, 255)
TEXT = (169, 177, 214, 255)
CODE = [(187, 154, 247, 255), (224, 175, 104, 255), (125, 207, 255, 255), (158, 206, 106, 255)]
LIMB = (169, 177, 214, 255)
BALL = (224, 175, 104, 255)
BALL_ON = (255, 214, 120, 255)
DOTS = [(247, 118, 142, 255), (224, 175, 104, 255), (158, 206, 106, 255)]
CONFETTI = [(247, 118, 142, 255), (224, 175, 104, 255), (158, 206, 106, 255), (125, 207, 255, 255), (187, 154, 247, 255)]
ZZZ = (192, 202, 245, 255)

# 3x5 glyphs, rows top to bottom.
GLYPHS = {
    ">": ["1..", ".1.", "..1", ".1.", "1.."],
    "?": ["11.", "..1", ".1.", "...", ".1."],
    "{": [".11", ".1.", "1..", ".1.", ".11"],
    "}": ["11.", ".1.", "..1", ".1.", "11."],
    "^": [".1.", "1.1", "...", "...", "..."],
    "z": ["111", "..1", ".1.", "1..", "111"],
}


class Cell:
    def __init__(self):
        self.img = Image.new("RGBA", (CELL, CELL), (0, 0, 0, 0))

    def px(self, x, y, c):
        if 0 <= x < CELL and 0 <= y < CELL:
            self.img.putpixel((int(x), int(y)), c)

    def rect(self, x0, y0, x1, y1, c):
        for y in range(int(y0), int(y1) + 1):
            for x in range(int(x0), int(x1) + 1):
                self.px(x, y, c)

    def glyph(self, ch, x, y, c):
        for j, row in enumerate(GLYPHS[ch]):
            for i, b in enumerate(row):
                if b == "1":
                    self.px(x + i, y + j, c)


def bot(c, dy=0, eyes="open", look=0, mouth="prompt", cursor=True, legs=(0, 0), arms=(0, 0),
        antenna=0, ball=BALL, screen=SCREEN, lines=None):
    """Draws the bot, `dy` pixels lower (negative: higher). eyes: open, closed, happy, wide;
    look: eye shift (-1, 0, 1); legs/arms: lift of left/right (pixels); antenna: lean (-1..1);
    lines: [(x0, x1, y, colour)] drawn on the screen under the eyes, instead of the prompt."""
    # Antenna, leaning from its base.
    for k, y in enumerate(range(6, 10)):
        c.px(20 + round(antenna * (3 - k) / 3), y + dy, LIMB)
    c.rect(19 + antenna, 3 + dy, 21 + antenna, 5 + dy, ball)
    # Window: border with clipped corners, title bar with three dots, screen.
    c.rect(10, 10 + dy, 29, 27 + dy, FRAME)
    c.rect(9, 11 + dy, 30, 26 + dy, FRAME)
    c.rect(10, 11 + dy, 29, 12 + dy, BAR)
    for i, col in enumerate(DOTS):
        c.px(12 + 2 * i, 11 + dy, col)
    c.rect(11, 13 + dy, 28, 25 + dy, screen)
    # Eyes.
    for ex in (15 + look, 23 + look):
        if eyes == "open":
            c.rect(ex, 15 + dy, ex + 1, 16 + dy, EYE)
        elif eyes == "wide":
            c.rect(ex, 14 + dy, ex + 1, 16 + dy, EYE)
        elif eyes == "closed":
            c.rect(ex - 1, 16 + dy, ex + 2, 16 + dy, EYE)
        elif eyes == "happy":
            c.px(ex - 1, 16 + dy, EYE); c.rect(ex, 15 + dy, ex + 1, 15 + dy, EYE); c.px(ex + 2, 16 + dy, EYE)
    # Mouth: the prompt with its cursor, or whatever the emote shows.
    if lines is not None:
        for x0, x1, y, col in lines:
            c.rect(x0, y + dy, x1, y + dy, col)
    elif mouth == "prompt":
        c.glyph(">", 13, 19 + dy, PROMPT)
        if cursor:
            c.rect(17, 23 + dy, 19, 23 + dy, PROMPT)
    elif mouth == "smile":
        c.px(17, 20 + dy, PROMPT); c.rect(18, 21 + dy, 21, 21 + dy, PROMPT); c.px(22, 20 + dy, PROMPT)
    elif mouth == "o":
        c.rect(19, 20 + dy, 20, 21 + dy, PROMPT)
    # Arms at the sides, legs below.
    c.rect(7, 19 + dy - arms[0], 8, 20 + dy - arms[0], LIMB)
    c.rect(31, 19 + dy - arms[1], 32, 20 + dy - arms[1], LIMB)
    for lx, lift in ((14, legs[0]), (24, legs[1])):
        c.rect(lx, 28 + dy, lx + 1, 31 + dy - lift, LIMB)
        c.rect(lx - 1, 32 + dy - lift, lx + 2, 32 + dy - lift, LIMB)


def strip(name, frames):
    w = CELL * len(frames)
    sheet = Image.new("RGBA", (w, CELL), (0, 0, 0, 0))
    for i, cell in enumerate(frames):
        sheet.paste(cell.img, (i * CELL, 0))
    sheet = sheet.resize((w * SCALE, CELL * SCALE), Image.NEAREST)
    sheet.save(os.path.join(OUT, name + ".png"), optimize=True)
    return len(frames)


def frames(n, draw):
    out = []
    for i in range(n):
        c = Cell()
        draw(c, i)
        out.append(c)
    return out


# Resting pose first (render.lua shows frame 0 still), then a walk cycle: the subagent minis.
def rest(c, i):
    if i == 0:
        return bot(c)
    step = (i - 1) % 4
    legs = [(2, 0), (0, 0), (0, 2), (0, 0)][step]
    arms = [(0, 1), (0, 0), (1, 0), (0, 0)][step]
    bot(c, dy=-1 if step in (1, 3) else 0, legs=legs, arms=arms, cursor=(i // 2) % 2 == 0)


def thinking(c, i):
    look = [0, -1, -1, 0, 1, 1][(i // 2) % 6]
    dots = (i // 3) % 4
    lines = [(13 + 3 * k, 14 + 3 * k, 21, TEXT) for k in range(dots)]
    bot(c, look=look, lines=lines, antenna=[0, 1, 0, -1][(i // 3) % 4])


def typing(c, i):
    n = i % 8
    lines = [(13, 15, 19, PROMPT)] + [(13, 13 + min(n, 7) * 2, 22, TEXT)]
    bot(c, lines=lines, arms=((1, 0) if i % 2 else (0, 1)), dy=0)
    if n == 7:
        c.rect(13 + 14, 21, 13 + 14, 23, PROMPT)  # cursor at the end of the line


def reading(c, i):
    off = i % 4
    lines = []
    for k in range(4):
        y = 18 + 2 * k - off // 2
        if 18 <= y <= 24:
            lines.append((13, 13 + [12, 8, 14, 6][(k + i // 4) % 4], y, TEXT))
    bot(c, look=[-1, 0, 1, 0][(i // 3) % 4], lines=lines)


def coding(c, i):
    n = i % 12
    lines = []
    for k in range(min(n // 3 + 1, 3)):
        lines.append((15, 15 + [8, 5, 10][k], 19 + 2 * k, CODE[(k + i // 12) % len(CODE)]))
    bot(c, lines=lines, arms=((1, 0) if i % 2 else (0, 1)))
    c.glyph("{", 12, 19, CODE[0])
    if n >= 9:
        c.glyph("}", 25, 19, CODE[0])


def listening(c, i):
    lean = [0, 1, 1, 0, -1, -1][i % 6]
    bot(c, eyes="wide", mouth="none", lines=[], antenna=lean, ball=BALL_ON if (i // 3) % 2 == 0 else BALL)
    c.glyph("?", 18, 19, PROMPT if (i // 3) % 2 == 0 else TEXT)


def party(c, i):
    jump = [0, -1, -2, -3, -2, -1, 0, 0][i % 8]
    arms = (3, 3) if jump < 0 else (0, 0)
    bot(c, dy=jump, eyes="happy", mouth="smile", arms=arms, legs=(1, 1) if jump < 0 else (0, 0))
    for k in range(10):
        x = (k * 7 + i * (1 + k % 3)) % 38 + 1
        y = (k * 11 + i * 2) % 36 + 1
        c.px(x, y, CONFETTI[k % len(CONFETTI)])


def idle(c, i):
    blink = i % 16 in (10, 11)
    bot(c, eyes="closed" if blink else "open", cursor=(i // 4) % 2 == 0,
        look=[0, 0, 0, 1, 1, 0, 0, -1][(i // 2) % 8])


def sleeping(c, i):
    bot(c, dy=1 if (i // 8) % 2 else 0, eyes="closed", mouth="o", cursor=False, screen=DIM_SCREEN)
    for k in range(2):
        t = (i + 8 * k) % 16
        x, y = 30 + t // 3, 8 - t // 2
        if t < 14:
            c.glyph("z", x, y, ZZZ)


EMOTES = {
    "rest": (9, rest),
    "thinking": (12, thinking),
    "typing": (8, typing),
    "reading": (12, reading),
    "coding": (12, coding),
    "listening": (12, listening),
    "party": (16, party),
    "idle": (16, idle),
    "sleeping": (16, sleeping),
}


def main():
    os.makedirs(OUT, exist_ok=True)
    manifest_path = os.path.join(ROOT, "sprites.json")
    with open(manifest_path) as f:
        manifest = json.load(f)
    for name, (n, draw) in EMOTES.items():
        manifest["opencode/" + name] = strip(name, frames(n, draw))
    with open(manifest_path, "w") as f:
        json.dump(manifest, f, indent=2, sort_keys=True)
        f.write("\n")
    print(f"Wrote {len(EMOTES)} strips to {OUT}")


if __name__ == "__main__":
    main()
