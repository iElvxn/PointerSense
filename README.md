# PointerSense

A Chrome extension that corrects imprecise clicks for people with hand tremor.
CSE 518 project, Stony Brook University.

When a click lands near, but not on, the control the user meant, PointerSense works out the
intended target and activates it:

1. **Tier 1, geometric (instant).** Finds clickable elements within 40 px of the click.
   - Empty space, or a click already clearly on a control: the click passes through untouched.
   - A near miss with one clear candidate: that candidate is activated immediately.
2. **Tier 2, LLM (ambiguous clicks).** When two or more controls are about equally close, Claude
   Haiku picks the likely one. It sees the candidates (label, role, distance, direction), the page
   context (title, nearby heading, recent clicks) and this user's past corrections on the site.
   - Confident: the control is clicked and a **"Clicked 'X' · Wrong?"** toast appears for 4 s.
   - Unsure, or the API is unavailable: a choice panel with large numbered buttons (keys 1–3, Esc).
3. **Personalization (lightweight RAG).** Every choice from the panel or "Wrong?" is stored per
   site. The five most similar past corrections (TF-IDF cosine similarity plus a recency bonus)
   are included in later prompts.

## Install

Requires a recent version of Chrome (121 or later).

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select the `extension/` folder.
3. Open the extension's **Options** (right-click the toolbar icon, then **Options**).
   Paste an Anthropic API key (from [console.anthropic.com](https://console.anthropic.com)),
   click **Save**, then **Test key**.

Without a key, PointerSense still works: ambiguous clicks always show the choice panel.

After changing any code, click the reload icon on the extension's card and refresh open pages.

## Use

- **Toolbar popup:** turn PointerSense on or off, disable it on the current site, see the status.
- **Options page:** the API key; the confidence threshold (default 0.75); search radius (40 px);
  ambiguity margin (12 px); Claude timeout (2.5 s); turning Claude or personalization on and off;
  exporting logs (CSV or JSON); clearing logs and corrections.

PointerSense never intercepts:
- clicks inside text fields
- clicks with a modifier key held, or right and middle clicks
- touch input
- presses on scrollbars
- clicks while text is selected

## Test bench (tremor simulator)

```
python -m http.server 8000 -d test-page
```

Open <http://localhost:8000>. The badge should read **Extension connected**.

- **Scenarios:** email toolbar, shopping row, checkout form, nav and pagination, settings toggles.
  Each comes in three sizes: small (24 px targets, 4 px gaps), medium (32/8) and large (44/12).
- **Simulated clicks:**
  - Each click is the intended target's centre plus Gaussian scatter (σ, default 14 px) and a
    4–6 Hz tremor component.
  - Click points are seeded, so every condition is scored on identical points.
  - Each scenario has a habit target the simulated user picks in 70% of trials (set by
    **Habit rate**).
- **Conditions:**

  | Condition | What it measures |
  |---|---|
  | Baseline | Plain hit test, no correction |
  | Geometric | Tier 1 only (an ambiguous click goes to the nearest candidate) |
  | Full, no personalization | Tiers 1 and 2, past corrections not used |
  | Full + personalization | Tiers 1 and 2 after a warm-up block that builds corrections |

- **Simulated user:** in the panel, picks the intended target if it is listed, otherwise "None".
  After a confident wrong click, presses "Wrong?" and picks the intended target.
- **Metrics:**
  - accuracy (the intended target ends up activated)
  - wrong-activation rate (a wrong target was activated first)
  - extra-step rate (the panel was shown)
  - rate of clicks sent to the LLM
  - median and 90th-percentile latency

  Download the per-trial CSV with **Download CSV**.
- **Manual mode:** highlights a target for a real person to click with a real mouse. The same
  metrics are recorded.

`test-page/smoke.html` is a small page for quick manual checks.

The test page drives the extension through `CustomEvent`s (`pointersense:simulate`, `:result`,
`:resolve`, `:resolved`, `:reset`). These are only honoured on pages that contain
`<meta name="pointersense-test" content="1">`.

## Development

```
npm test
```

Runs the unit tests on Node 22 or later; there are no dependencies to install.

```
extension/
  manifest.json      MV3 manifest
  background.js      service worker: API key, Claude calls, retrieval, storage, logging
  content/
    loader.js        classic script that imports content.js as a module
    content.js       click interception pipeline + test hook
    dom.js           finds and describes clickable elements near a point
    ui.js            spinner, highlight, toast, choice panel (shadow DOM)
  lib/               pure logic, unit-tested in Node
    geometry.js      distances and Tier 1 classification
    descriptor.js    element info → compact descriptor
    retrieval.js     correction store, TF-IDF ranking
    prompt.js        Claude request body, system prompt, response validation
    api.js           Messages API call with timeout
    settings.js      defaults and validation
    log.js           decision log, CSV
    interactive.js   what counts as clickable; when to intercept
  popup/, options/   toolbar popup and settings page
test-page/           tremor simulator test bench
tests/               Node unit tests
results/             CSVs from validation runs
docs/superpowers/    design spec and implementation plan
```

## Privacy

- **Sent to the Claude API, for ambiguous clicks only:**
  - up to 6 nearby controls' descriptors: visible label, role, tag, link path (no query string),
    size, distance and direction from the click, nearest heading, landmark
  - the page title and origin
  - labels of the last 3 controls clicked on the page
  - up to 5 past corrections for the site, in the form `chose "X" over "Y"`

  Never sent: text typed into fields, full page content, or full URLs.
- **Stored locally** (`chrome.storage.local`, never synced):
  - the API key
  - settings
  - up to 200 corrections per site
  - up to 5,000 decision log records: the clicked control's label, tier, confidence and timing

  Clear them from the options page.

## Known limitations

- A handler that only accepts trusted events (`event.isTrusted`) ignores PointerSense's
  synthetic click.
- "Wrong?" cannot undo what the first click did, such as navigating to another page.
- Buttons nested inside a larger clickable element, such as a clickable card, collapse into that
  element.
- Cross-origin iframes and touch input are not handled.
- The first click after selecting text is not corrected.
