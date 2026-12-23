# Demo script (8 to 10 minutes)

For a mixed technical and business audience. Every number below was read from the running app
(default settings, 17 December 2026). Times were measured on the
24-core demo server with a headless browser; rehearse on the laptop you will present from.

**The story in one sentence:** free satellite images plus an open model can show which sites leak methane,
how often, and whether it stopped, as long as we are honest about what the method cannot see.

## Before the demo

The demo runs locally from the production build. There is no hosted version.

- [ ] In the project folder: `export PATH=~/.local/node/bin:$PATH`, then `pnpm build && pnpm start`.
- [ ] Open http://localhost:3000. Any user name; the password is `APP_PASSWORD` from `.env`. Log in
      beforehand so the password prompt does not appear on screen.
- [ ] Open all three demo sites once, then Lab and Learn, so their data is in the browser cache.
- [ ] Preload the model: in the Scene inspector press **Run model now** once (54 MB; first click about 2 s
      on the server, then about 0.4 s per scene). Use `localhost`, not an IP address: browsers turn off the
      fast modes on plain-http IP addresses.
- [ ] If the laptop's graphics chip causes trouble, run `localStorage["methane-backend"]="wasm"` in the
      browser console and reload.
- [ ] Rehearse the exact live location and dates you will show, so the result is cached.
      Open this link and press **Run live analysis**:
      http://localhost:3000/?lat=37.7679&lon=53.91762&from=2026-10-01&to=2026-10-31
      About 25 s the first time, under 1 s after that in the same browser.
- [ ] Save the Algeria report as a PDF on the desktop. It is the last-resort fallback.
- [ ] Window at least 1280 × 720, browser zoom 100%, notifications off. Return to Monitor, Algeria.

| Needs internet                                                                                                    | Works offline                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Satellite background of the map and globe, location search, live analysis, global plume map (its background only) | The three demo sites: timeline, scenes, masks, table, mitigation check, Lab, Learn, Site report, exports, **Run model now**, the list and points in Explore |

## Walkthrough

### 1. The problem (45 s) · Monitor, Algeria

**Do:** start on Monitor with the Algeria site loaded.

**Say:** "Methane is the second most important greenhouse gas after CO₂, and a small number of very large leaks in oil and gas do outsized damage. Nobody can stand next to every site. Sentinel-2
photographs the whole land surface every five days, for free. This tool asks one question of those images:
is this site leaking?"

### 2. One site, six months (90 s) · Monitor, Algeria

**Do:** point at the three figures at the top, then the timeline. Click **2024-08-30** in the table.

**Expect:** 63 scenes, 31 detections (49%), median 2.05 t/h. On 30 August: 4.83 t/h (range 2.95 to 6.72).

**Say:** "Each mark is one satellite pass. The blue dots are plumes the model found. We always show a range,
because wind is uncertain. The site emits steadily through the summer and then largely stops in late
October."

**Do:** in the scene inspector, drag the target and reference slider, then choose **RGB ↔ MBMP**.

**Say:** "To the eye there is nothing here. The signal only appears in infrared, compared with another day."

### 3. Run the model now (60 s) · Scene inspector

**Do:** under **Scenes you can run live** choose **2024-08-08**, then press **Run model now**. Optional: **Run all 7**.

**Say:** "The demo results were computed in advance so that they load quickly. This runs the same model
file right now, on this laptop. Nothing is sent to a server."

**Expect:** the same plume as the stored result. The panel says "Matches the stored result", about 0.4 s,
4.48 t/h against the expert label's 4.98. **Run all 7** takes about 4 s.

### 4. Did the fix work? (60 s) · Mitigation check

**Do:** in **Mitigation check**, enter **25 October 2024**.

**Expect:** "reduced". Before: 29 of 41 scenes (71%), median 2.1 t/h. After: 2 of 22 (9%), median 0.4 t/h.

**Say:** "For an operator or a regulator this is the useful part: evidence that something changed. It does
not tell us why, and I do not know of a confirmed repair on that date. I chose it from the data."

### 5. How it works (2 min) · Learn

**Do:** click **Learn**. Step through with **Next**: 1 August 2024, Turkmenistan.

**Expect:** signal −1.0%; plume 11.5 ha; mass 356 kg; rate 7.1 t/h (range 4.4 to 9.7). IMEO's label: 7.5 ± 2.9.

**Say, by step:** "The day we check. A clear day to compare with. Methane takes about one percent of the
band 12 light, so it is faint. The neural network recognises the shape. Three sanity checks. Then mass, and
with the wind, a rate."

**Do:** press **A rate that went wrong**, then steps 3 and 7.

**Expect:** 56.9 t/h against IMEO's 2.5: 23 times too high.

**Say:** "I want to show you a failure. On the comparison day something at the site glowed in infrared, most
likely a gas flare. Its absence was counted as methane. The model was right that there is a plume; the rate
is wrong. That is why a person should look at the images before acting on a number."

### 6. How good is it? (60 s) · Learn, then Lab

**Do:** scroll to **What it cannot do**. Optional: **Lab**, and set the validation filter to **IMEO**.

**Expect:** 72 of 92 labelled plumes found, 20 missed, and 17 of 89 detections without a label. In Lab, Algeria
alone gives 27 hits, 3 misses, 4 extras. (With **all sources** selected it shows 28, 10 and 3. Use IMEO.)

**Say:** "On these three sites it found about four in five of the plumes that UN analysts labelled. Three
sites are not proof for everywhere."

### 7. Any place on Earth (90 s) · Explore, then Monitor

**Do:** open **Explore** and show the global map of published plumes. Then open the rehearsed link
(37.7679, 53.91762, October 2026, western Turkmenistan) and press **Run live analysis**.

**Say:** "These are plumes other missions have published. And for any location we can fetch the open
Sentinel-2 images and run the model here, with no account and no key."

**Expect:** Explore: 44,521 plumes. Live: 9 scenes, 8 clear, 6 with a plume, median 5.99 t/h. Carbon Mapper saw
plumes at the same place within a day of several of them; its rates can differ a lot from ours.

Spare locations: 38.33055, 54.02822, October 2026 (6 plumes in 7 clear scenes, median 7.7 t/h); 28.0878, 9.78368,
March 2026 (1 plume on 17 March, 5.4 t/h). **Do not improvise** with "Analyse this site" on a random top emitter:
many were seen on a single day, and a run around one (Balkanabat) took a minute and found nothing.

If nothing is found, say: "No plume detected above about one tonne per hour on these clear scenes." Never
say "no leak".

### 8. Take it with you (45 s) · Site report

**Do:** Monitor, Algeria, with the mitigation date set: **Export**, **Site report (PDF)**, then **Print or save
as PDF**.

**Expect:** three pages: findings, timeline, example scene, before and after, every detection, method,
limitations and sources.

**Say:** "One click gives a document you can send, including what it does not prove."

**Close:** "So: free images, an open model, and an answer per site in minutes. The next step would be to
check it against sites where we know the truth on the ground."

## If something fails

| Problem                         | Do this                                                                                                                     |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| No internet                     | Skip step 7. The map background is empty; say so and work with the scene inspector, Learn and the report.                   |
| Live analysis is slow or errors | Press **Cancel**, say "this depends on a public archive", and show Yemen: 55 scenes, 19 detections (35%), median 1.6 t/h.   |
| "Run the model" fails or stalls | Go to Learn, step 4: the same model's stored output.                                                                        |
| A page looks wrong              | Reload. The address holds the demo site, settings and selected scene. A **live** result is lost on reload, so run it again. |
| The server stopped              | `pnpm start` again (a few seconds; no rebuild needed).                                                                      |
| The laptop fails                | Open the PDF saved beforehand and talk through it.                                                                          |

## Things to know, so they do not surprise you

- **The 57 t/h point** on Algeria's timeline (12 October 2024) is the failure explained in Learn. Bring it up
  before someone else does.
- **"Total emitted (rough)"** for Algeria is about 4,500 t. It leaves out three implausible rates, mainly that one
  point. Do not quote it as a result.
- **Live analysis finds fewer plumes than the demo data.** On the same labelled scenes it found 65 of 91 with 6
  extras (demo: 72 of 92 with 17). The model is sensitive to how the image grid falls, so live mode averages four
  slightly shifted runs. Expect somewhat worse at new places (docs/model-io.md §9).
- **Some detected plumes have a rate near zero** (for example 27 September 2024, Algeria). The model sees a
  plume, but the signal is too weak or the reference too poor to weigh it.
- Two weak detections after the Algeria stop (1 and 11 November, 0.3 and 0.5 t/h) are below the usual
  detection limit. The second one coincides with a Carbon Mapper plume of 0.57 t/h.
- The model was developed by UNEP-IMEO. We built the application around it; we did not train it.

## Hard questions

1. **Is the model really running, or is this canned?**
   The three demo sites are precomputed, using the same model file. Live analysis and the "run the model now"
   button run it in this browser. The thresholds and detector choice always recompute on the spot,
   from the stored probability maps.

2. **How accurate is it?**
   On our three demo sites, against UN analysts' labels: 72 found, 20 missed, 17 without a label. It varies:
   Algeria found 27 of 30, Yemen only 17 of 30. These scenes are from the model's own test set. For 697 unseen
   sites, the authors report 78% of plumes found with an 8% false positive rate (arXiv:2511.21777).

3. **How many detections are false?**
   17 of 89 have no matching label. Some will be false, some may be real plumes the analysts did not label. We
   cannot tell which without ground data. Raising the probability threshold in Lab trades one for the other.

4. **Can I trust the rates?**
   As an order of magnitude. Of the 72 matched plumes, 61 were within a factor of two of IMEO's rate; one was
   23 times too high. The range covers wind and noise, not every kind of error. IMEO's rates are estimates from
   the same images too, not measurements on the ground.

5. **How small a leak can you see?**
   About 1 to 2 t/h over even desert ground (Gorroño et al. 2023), and much worse over fields, cities or water.
   Most leaks are smaller. This finds the very large ones and cannot show that a site is clean.

6. **Why is the simple MBMP method so poor here?**
   It found 9 of the same 92 plumes, with 19 extras. It uses one fixed cut-off, and changes in the ground are
   as strong as the methane signal, which is often below one percent. Our threshold was also only tuned by eye.
   It is a baseline, not a fair test of what an expert could do with the method.

7. **How fresh is the data?**
   Two satellites give a pass every five days at the same viewing angle, more often where passes overlap. They
   need daylight and clear sky. Images then take some hours to about a day to be published; we have not measured that delay. A leak between
   two passes is never seen. This is monitoring, not an alarm.

8. **Carbon Mapper saw plumes you missed. Why?**
   True: at the Turkmenistan site it published nine and we matched none. All nine were seen on one day, 3 December 2024, and those with a rate were 0.4 to 1.4 t/h, around or below our limit. Their instrument resolves methane's spectrum and detects much smaller plumes; ours
   covers the whole world for free. They complement each other.

9. **Can we use this commercially?**
   Not as it stands. The model weights and dataset are CC BY-NC-SA 4.0: non-commercial, credit required, and
   adaptations under the same licence. A product needs an agreement with UNEP-IMEO or a model of its own.

10. **What would production need?**
    Validation on many more sites and controlled releases; better cloud masks and alignment of the two images; a
    check for flares in the reference image; scheduled server-side processing with stored results; an analyst
    review step; and a licence. Earth Engine is one possible later upgrade for imagery. This POC does not use it.
