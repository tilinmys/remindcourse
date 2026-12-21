"""Search Openverse (CC0 StockSnap photos) and build labelled contact sheets for review."""
import json, sys, io, requests
from PIL import Image, ImageDraw
OUT = sys.argv[1]
H = {'User-Agent': 'remind-prototype-image-picker/1.0'}
QUERIES = {
  'login':    ['woman reading', 'woman relaxing home'],
  'w1':       ['woman meditation', 'woman thinking'],
  'w2':       ['woman writing notebook', 'puzzle'],
  'w3':       ['woman yoga', 'woman nature calm'],
  'w4':       ['woman sleeping', 'bed morning'],
  'w5':       ['women friends', 'woman walking'],
  'w6':       ['woman journal coffee', 'woman laptop planning'],
  'complete': ['happy woman', 'woman sunset'],
}
meta = {}
for key, qs in QUERIES.items():
    seen, res = set(), []
    for q in qs:
        r = requests.get('https://api.openverse.org/v1/images/', params={'q': q, 'license': 'cc0', 'source': 'stocksnap', 'page_size': 8}, headers=H, timeout=30)
        r.raise_for_status()
        for p in r.json()['results']:
            if p['id'] in seen or (p.get('width') or 0) < 2000: continue
            seen.add(p['id']); res.append(p)
    res = res[:12]
    tiles = []
    meta[key] = []
    for i, p in enumerate(res):
        try:
            img = Image.open(io.BytesIO(requests.get(p['url'].replace('/960w/', '/280h/'), headers=H, timeout=30).content)).convert('RGB')
        except Exception as e:
            img = Image.new('RGB', (280, 187), 'gray')
        img.thumbnail((300, 200)); tiles.append(img)
        meta[key].append({'i': i, 'title': p['title'], 'url': p['url'], 'creator': p['creator'], 'creator_url': p.get('creator_url'),
                          'page': p['foreign_landing_url'], 'license': p['license'], 'w': p['width'], 'h': p['height']})
    sheet = Image.new('RGB', (4 * 310, 3 * 230), 'white')
    d = ImageDraw.Draw(sheet)
    for i, t in enumerate(tiles):
        x, y = (i % 4) * 310, (i // 4) * 230
        sheet.paste(t, (x, y)); d.text((x + 4, y + 205), f'{key} #{i}', fill='black')
    sheet.save(f'{OUT}/{key}.jpg', quality=78)
    print(key, len(res))
json.dump(meta, open(f'{OUT}/meta.json', 'w'), indent=1)
