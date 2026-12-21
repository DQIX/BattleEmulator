"""Fit a dot classifier from labelled RGB24 crops and the private G12B dictionary.

Requires numpy and scikit-learn (1.10). Capture both recordings at native size:
ffmpeg -ss 01:32:14 -i D-uw5B9n3_8.mp4 -t 90 -vf 'fps=4,crop=864:136:64:568' -pix_fmt rgb24 -f rawvideo any.rgb
ffmpeg -ss 00:29:00 -i SaCQBpX6PDA.mp4 -t 150 -vf 'fps=1,crop=864:136:64:568' -pix_fmt rgb24 -f rawvideo solo.rgb
python3 tools/learn-vision-ink.py glyphs12.bin any.rgb solo.rgb
The two output filters are burudogaInk in public/vision_new.js.
"""
import sys
import numpy as np
from sklearn.linear_model import LogisticRegression


def dictionary(path):
    records = np.fromfile(path, dtype='<u4', offset=12).reshape(-1, 7)
    result = {}
    for code, *pairs in records:
        cols = np.array(pairs)[:, None] >> [0, 12]
        result[chr(code)] = (cols.reshape(1, 12) >> np.arange(12)[:, None]) & 1
    return result


# Transcriptions of the two message rows. One space advances nine DS dots.
any_percent = [
    (11, 18, '', 'ブルドーガが あらわれた！'),
    (21, 24, '', 'あの こうげき！'),
    (24, 29, 'ブルドーガに', '９の ダメージ！'),
    (30, 33, '', 'ブルドーガの こうげき！'),
    (33, 38, 'あは', '１０の ダメージを うけた！'),
    (42, 46, '', 'あの こうげき！'),
    (46, 50, 'ブルドーガに', '８の ダメージ！'),
    (51, 55, '', 'ブルドーガの こうげき！'),
    (55, 60, 'あは', '９の ダメージを うけた！'),
    (67, 71, 'ブルドーガに', '８の ダメージ！'),
    (74, 80, 'ブルドーガは', 'ガレキを 落としてきた！'),
    (81, 88, 'あは', '５の ダメージを うけた！'),
    (91, 95, '', 'あの こうげき！'),
    (113, 120, 'あは', 'ホイミを となえた！'),
    (120, 125, 'あの', 'キズが かいふくした！'),
    (126, 130, '', 'ブルドーガの こうげき！'),
    (142, 147, 'ブルドーガに', '８の ダメージ！'),
    (204, 208, '', 'ブルドーガの こうげき！'),
    (287, 292, 'あは', 'やくそうを つかった！'),
    (357, 360, 'ブルドーガに', '８の ダメージ！'),
]


solo = [
    (29, 31, '', 'ブルドーガが あらわれた！'),
    (34, 35, '', 'ブルドーガの こうげき！'),
    (35, 36, 'あは', '８の ダメージを うけた！'),
    (37, 38, '', 'あの こうげき！'),
    (38, 39, 'ブルドーガに', '９の ダメージ！'),
    (39, 41, 'ブルドーガは', 'ガレキを 落としてきた！'),
    (41, 43, 'あは', '５の ダメージを うけた！'),
    (45, 46, 'ブルドーガに', '８の ダメージ！'),
    (46, 47, '', 'ブルドーガの こうげき！'),
    (62, 64, 'ブルドーガに', '１０の ダメージ！'),
    (65, 66, 'あは', '１０の ダメージを うけた！'),
    (68, 69, 'ブルドーガに', '８の ダメージ！'),
    (70, 71, 'あは', '９の ダメージを うけた！'),
    (81, 82, '', 'ブルドーガの こうげき！'),
    (85, 86, 'ブルドーガに', '８の ダメージ！'),
]


def patches(a):
    return np.lib.stride_tricks.sliding_window_view(a, (3, 3), axis=(1, 2)).reshape(-1, 9)


def samples(path, examples, glyphs):
    clip = np.memmap(path, np.uint8, 'r').reshape(-1, 136, 864, 3)
    x = np.floor(18.25 + (np.arange(217) + .5) * 3.75 - .5).astype(int)
    for start, stop, *lines in examples:
        for row, line in enumerate(lines):
            y = np.floor(9.5 + row * 67.5 + (np.arange(13) + .5) * 3.75 - .5).astype(int)
            tl, tr, bl, br = [clip[start:stop, y[:, None]+dy, x+dx].astype(float)
                              for dy in (0, 1) for dx in (0, 1)]
            rgb = (tl + tr + bl + br) / 4
            gray = rgb.mean(axis=3)
            chroma = np.ptp(rgb, axis=3)
            slope = (tl - br).mean(axis=3)
            ink = np.zeros((13, 217), dtype=int)
            cursor = 0
            for letter in line:
                if letter == ' ':
                    cursor += 9
                else:
                    ink[:12, cursor:cursor+12] = glyphs[letter]
                    cursor += 12
            features = np.column_stack([patches(gray), patches(chroma), patches(slope)]) / 255
            target = np.tile(ink[1:12, 1:216].ravel(), stop-start)
            # A foreground dot down and right occludes the cast shadow.
            overlap = np.tile(ink[2:13, 2:217].ravel(), stop-start)
            yield features, target, overlap


if __name__ == '__main__':
    font, any_path, solo_path = sys.argv[1:]
    glyphs = dictionary(font)
    data = [*samples(any_path, any_percent, glyphs), *samples(solo_path, solo, glyphs)]
    X, Y, overlap = map(np.concatenate, zip(*data))
    for flag in (0, 1):
        mask = overlap == flag
        model = LogisticRegression(alpha=.005, max_iter=500).fit(X[mask], Y[mask])
        print(np.append(model.coef_[0], 255*model.intercept_).round(3).tolist())
