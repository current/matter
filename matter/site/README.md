# matter.pm

The landing page. Plain HTML, CSS and two small scripts, with no framework, outside requests or trackers. The page is built around the logo: a cube whose speech cutout holds the app, and which turns to a new face as you scroll.

| Path             | What it is                                                                       |
| ---------------- | -------------------------------------------------------------------------------- |
| `src/index.html` | The page and its words                                                           |
| `src/site.css`   | Its styles, inlined at build                                                     |
| `src/cube.js`    | The cube: one shader, drawn only while something moves                           |
| `src/text.html`  | `/privacy` and `/terms`, from the Markdown in `legal/`                           |
| `images/`        | Real pictures of the app, light and dark                                         |
| `drafts/`        | Front pages B and C; `FRONT` in `build.mjs` picks which is at `/`                |
| `public/`        | Files copied as they are: headers, robots, sitemap, icon and share picture       |
| `build.mjs`      | Writes `dist/`                                                                   |
| `shoot.mjs`      | Takes the app's pictures again with `matter/ui-shot.mjs` and its `site-*` scenes |
| `portrait.mjs`   | Takes the share picture and the still cube from the built page                   |

## Look at it

```bash
node matter/site/build.mjs --serve
```

It serves <http://127.0.0.1:4173> until you press Ctrl+C. All three front pages open at `/?v=a`, `/?v=b` and `/?v=c`, whichever one is at `/`.

## Take the pictures again

Run these after a visible change to the app or the first screen, then look at every file in `images/`:

```bash
node matter/ui-shot.mjs --serve --scene site-question --scale 2   # leave it running
node matter/site/shoot.mjs                                        # in another terminal
node matter/site/portrait.mjs
node matter/ui-shot.mjs --stop
```

The desktop pictures use a 780-point window, so the cube shows the app at about its real size. `shoot.mjs agents` takes only that picture. `shoot.mjs --reuse` converts the last ones again.

## The window page

`src/window/` is a front page of its own, at `/?v=window`. Its app window and cards are not pictures: `capture/lift.mjs` reads the real app's rendered elements in light and dark and writes them as plain HTML and CSS into `lifted.json`. `window.js` then plays them. To lift them again after a visible change to the app, start the app anew for each of the two steps, since each answers the seeded question:

```bash
node matter/ui-shot.mjs --serve --scene site-question --scale 2   # leave it running
node matter/ui-shot.mjs --scene site-agents --theme light --width 1200 --height 760 \
  --do matter/site/src/window/capture/hero.mjs
node matter/ui-shot.mjs --stop                                    # then serve again
node matter/ui-shot.mjs --scene site-approval --theme light --width 1232 --height 640 \
  --do matter/site/src/window/capture/needs.mjs
node matter/site/src/window/capture/join.mjs
```

`node matter/site/build.mjs --one-file` also writes the page as one file, `.t3/site-window/matter-window.html`.

## Put it online

It runs as static assets on Cloudflare Workers, which is free for a site like this. `matter.pm` has to be a zone in the Cloudflare account you sign in to.

1. Sign in once: `npx wrangler login`
2. Build: `node matter/site/build.mjs`
3. Check without publishing: `npx wrangler deploy --dry-run --config matter/site/wrangler.jsonc`
4. Publish: `npx wrangler deploy --config matter/site/wrangler.jsonc`

The first publish connects `matter.pm` and makes its DNS record and certificate. If the zone already has an A, AAAA or CNAME record for `matter.pm`, delete it first. `share.matter.pm` is a separate Worker and isn't touched.

Leave Web Analytics, Rocket Loader and email obfuscation off for the zone. They add scripts, which the page's content security policy blocks and its text says it doesn't have.

Then check it:

```bash
curl -sI https://matter.pm | grep -i content-security-policy
curl -s -o /dev/null -w '%{http_code}\n' https://matter.pm/nothing-here   # 404
curl -s -o /dev/null -w '%{http_code}\n' https://matter.pm/terms          # 200
curl -s -o /dev/null -w '%{http_code}\n' https://matter.pm/privacy        # 200
```

To go back to an earlier version: `npx wrangler rollback --config matter/site/wrangler.jsonc`.

## Pick the front page

Set `FRONT` in `build.mjs` to `"a"` (the cube), `"b"` (the conversation) or `"c"` (one sentence), then build and publish. The other two stay at `/?v=…`, out of search.
