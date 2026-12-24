# matter.pm

The landing page, the terms, the privacy policy and the page for a missing address. Plain HTML, CSS and one small script, with no framework, outside requests or trackers.

| Path                        | What it is                                                                 |
| --------------------------- | -------------------------------------------------------------------------- |
| `src/index.html`            | The front page and its words                                               |
| `src/front.css`, `front.js` | Its styles, inlined at build, and its script                               |
| `src/base.css`              | What every page shares: type, colours, the top bar and the foot            |
| `src/text.html`, `text.css` | `/privacy` and `/terms`, from the Markdown in `legal/`                     |
| `src/signed-in.html`        | `/signed-in`, where Clerk sends someone who made an account in the browser |
| `src/art/`                  | The photograph and the picture of the app, in the sizes the page asks for  |
| `public/`                   | Files copied as they are: headers, robots, sitemap, icon and share picture |
| `build.mjs`                 | Writes `dist/`                                                             |
| `share.mjs`                 | Takes the share picture from the first screen                              |

The agents' marks come from the app's own code at build time.

## Look at it

```bash
node matter/site/build.mjs --serve
```

It serves <http://127.0.0.1:4173> until you press Ctrl+C.

## Change it

- After a new headline or photograph, run `node matter/site/share.mjs` and look at `public/share.png`.
- `front.css` places the photograph by its first lane rope, so a new crop needs the ratios beside `--rope` measured again.
- `src/art/app*` is Matter's own rendered window with example chats, in grey except for what needs you. Replace it when the app visibly changes.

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
