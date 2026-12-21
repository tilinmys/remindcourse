# Asset tools (Python 3, Pillow, requests, numpy, scipy, potracer)

Run from the project root.

1. **Trace the logo** into vector paths (writes JSON; `js/logo.js` is built from it):
   `python tools/trace_logo.py assets/brand/logo-source.png logo.json`
2. **Search free stock photos** (Openverse API, CC0 StockSnap photos) and save labelled contact sheets for review:
   `python tools/search_stock.py <folder-for-contact-sheets>`
3. **Download the chosen photos** (edit `PICK` in the script first) and write `assets/CREDITS.md`:
   `python tools/fetch_stock.py <folder>/meta.json assets/stock assets/CREDITS.md`
