import { sha256 } from "@noble/hashes/sha2";
import { DESIGN_HTML_TAGS } from "./matterDesign/designCanvasLayers.ts";
import { DESIGN_SVG_TAGS } from "./matterDesign/designCanvasSvg.ts";
import { artifactControls } from "./matterArtifactJsx.ts";
import { artifactPageScript } from "./matterArtifactPage.ts";

/** What surrounds an artifact's markup in its frame. Matter's page host uses this without a parser. */

export const ARTIFACT_HTML_TAGS: ReadonlySet<string> = new Set([
  ...DESIGN_HTML_TAGS,
  ...(
    "html head body style form fieldset legend output dialog datalist time kbd abbr address cite q " +
    "bdi bdo del ins samp var ruby rt rp audio video"
  ).split(" "),
]);
export const ARTIFACT_SVG_TAGS: ReadonlySet<string> = new Set([
  ...DESIGN_SVG_TAGS,
  "text",
  "tspan",
]);

export const UNPLAYABLE = {
  audio: "This sound can’t be played here.",
  video: "This video can’t be played here.",
};

/** A browser that can't decode a file says so in words, as the sanitizer does for other formats. */
const artifactPlayers = `
document.addEventListener("error", event => {
  const node = event.target;
  if (!(node instanceof HTMLMediaElement)) return;
  const note = document.createElement("p");
  note.textContent = node instanceof HTMLVideoElement ? ${JSON.stringify(UNPLAYABLE.video)} : ${JSON.stringify(UNPLAYABLE.audio)};
  node.replaceWith(note);
}, true);
`;

/** Tells the reader around the frame whether the page is scrolled. */
const scrollScript = `(()=>{let p,r=0,y=0,m=0;const send=()=>{r=0;const s=p?y>8:y>16&&m>48;if(s!==p){p=s;parent.postMessage({t:'matter:s',s},'*');}};const on=e=>{const t=e.target;if(t===window||t===document||t===document.documentElement||t===document.body){const d=document.documentElement,b=document.body;y=scrollY||d.scrollTop||(b?b.scrollTop:0);m=Math.max(d.scrollHeight,b?b.scrollHeight:0)-innerHeight;}else if(t instanceof Element&&t.clientHeight>=innerHeight*.4){y=t.scrollTop;m=t.scrollHeight-t.clientHeight;}else return;if(!r)r=requestAnimationFrame(send);};addEventListener('scroll',on,{capture:true,passive:true});})();`;

/** Every script a frame may run. A page names the ones it needs and can never bring its own. */
const FRAME_SCRIPTS = {
  controls: artifactControls,
  players: artifactPlayers,
  page: artifactPageScript,
  scroll: scrollScript,
};
export type ArtifactFrameScript = keyof typeof FRAME_SCRIPTS;
export const isArtifactFrameScript = (name: unknown): name is ArtifactFrameScript =>
  typeof name === "string" && Object.hasOwn(FRAME_SCRIPTS, name);

export const cspHash = (value: string) => `'sha256-${btoa(String.fromCharCode(...sha256(value)))}'`;
const scriptHashes: Partial<Record<ArtifactFrameScript, string>> = {};
export const frameScriptHashes = (names: ReadonlyArray<ArtifactFrameScript>) =>
  names.map((name) => (scriptHashes[name] ??= cspHash(FRAME_SCRIPTS[name])));

/** Pictures, sound and video a page may show: inline ones only. The page around a frame needs it too. */
export const ARTIFACT_MEDIA_POLICY = "img-src data:; media-src data:";

/** What comes before the style sheet, and between it and the markup. */
export function frameShell(options: {
  readonly policy: string;
  readonly styled: boolean;
  readonly scripts: ReadonlyArray<ArtifactFrameScript>;
  readonly saved: string;
  readonly nonce?: string | undefined;
}) {
  const { styled, scripts, saved, nonce } = options;
  const policy = `default-src 'none'; base-uri 'none'; form-action 'none'; connect-src 'none'; ${options.policy}`;
  const open = `<script${nonce ? ` nonce="${nonce}"` : ""}>`;
  return {
    head: `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer">${styled ? "<style>" : ""}`,
    scripts: `${styled ? "</style>" : ""}${scripts.map((name) => `${name === "page" ? `<script type="application/json">${saved}</script>` : ""}${open}${FRAME_SCRIPTS[name]}</script>`).join("")}`,
  };
}

/** The policy of a frame whose reader allows styles and scripts by hash alone. */
export const readerFramePolicy = (
  styleHash: string | null,
  scripts: ReadonlyArray<ArtifactFrameScript>,
) =>
  `style-src ${styleHash ?? "'none'"}; ${ARTIFACT_MEDIA_POLICY}; script-src ${frameScriptHashes(scripts).join(" ") || "'none'"}`;
