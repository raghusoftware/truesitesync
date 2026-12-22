# Play Store phone screenshots (v2, new design)

Eight 1080 × 1920 (9:16) PNGs, ready to upload to **Play Console → Main store listing → Phone screenshots** in this order:

| # | File | Headline (pain point) |
|---|------|-----------------------|
| 1 | screenshot-1-sites.png | All your sites. **One app.** |
| 2 | screenshot-2-profit.png | Know what every site **is really earning** |
| 3 | screenshot-3-labour.png | No more **muster registers** |
| 4 | screenshot-4-material.png | Material that never **walks off site** |
| 5 | screenshot-5-payments.png | Every rupee **in and out** |
| 6 | screenshot-6-party.png | Who owes you, **who you owe** |
| 7 | screenshot-7-tools.png | Estimate materials **in seconds** |
| 8 | screenshot-8-scan.png | Snap the bill. **We fill it in.** (OCR bill scan) |

Upload order is your choice — #8 (bill scanning) is a flagship feature and works well placed high (e.g. right after #2).

The app screens inside the phone frames are real screens of the app with demo data.
The template is in `tools/store-screens/`:
- `poster.html` + `make.py` — screens 1–7 (headlines + callouts; app screen pulled from `raw/<img>.png`).
- `poster-scan.html` — screen 8, self-contained (the in-phone purchase-bill screen is inline HTML, so it needs no `raw/` image). Render it at a 1080×1920 viewport (deviceScaleFactor 1) to regenerate `screenshot-8-scan.png`.
