"""Download the chosen CC0 photos, re-encode them (large + small), and write CREDITS.md."""
import json, sys, io, requests
from PIL import Image
META, OUT, CREDITS = sys.argv[1], sys.argv[2], sys.argv[3]
H = {'User-Agent': 'remind-prototype-image-picker/1.0'}
PICK = {  # key: (index on contact sheet, where it is used, why)
  'login':    (0, 'Login screen background', 'Woman reading quietly at home: calm, unhurried start'),
  'w1':       (6, 'Week 1 · Attention', 'Woman meditating: focus and noticing attention'),
  'w2':       (5, 'Week 2 · Memory', 'Hand writing notes beside a mug: building memory cues'),
  'w3':       (11, 'Week 3 · Stress and calm', 'Woman breathing in blossoms: slowing down, calm breath'),
  'w4':       (0, 'Week 4 · Sleep and rest', 'Resting in soft morning light: rest and routines'),
  'w5':       (5, 'Week 5 · Movement and connection', 'Two friends outdoors together: movement and connection'),
  'w6':       (0, 'Week 6 · Keeping it going', 'Woman planning with a notebook and tea: planning ahead'),
  'complete': (5, 'Program complete screen', 'Woman raising her arms in sunlight: celebration'),
}
meta = json.load(open(META))
rows = []
for key, (i, where, why) in PICK.items():
    m = meta[key][i]
    img = Image.open(io.BytesIO(requests.get(m['url'], headers=H, timeout=60).content)).convert('RGB')
    img.save(f'{OUT}/{key}.jpg', quality=82, optimize=True, progressive=True)
    sm = img.copy(); sm.thumbnail((480, 480)); sm.save(f'{OUT}/{key}-sm.jpg', quality=78, optimize=True, progressive=True)
    rows.append((key, where, why, m, img.size))
    print(key, img.size, m['title'], '-', m['creator'])
with open(CREDITS, 'w', encoding='utf-8') as f:
    f.write('# Photo credits\n\nAll photos are free stock images released under **CC0 1.0** (public domain) via '
            '[StockSnap](https://stocksnap.io), found through the [Openverse](https://openverse.org) API. '
            'No attribution is required, but credit is given here.\n\n'
            '| File | Used for | Why it fits | Photo | Photographer |\n|---|---|---|---|---|\n')
    for key, where, why, m, size in rows:
        f.write(f"| `assets/stock/{key}.jpg` | {where} | {why} | [{m['title']}]({m['page']}) | {m['creator']} |\n")
    f.write('\nEach photo also has a `-sm.jpg` version (480px) used for cards and thumbnails.\n')
