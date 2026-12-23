import {
  VOICE_WAVE_FRAG,
  VOICE_WAVE_VERT,
  type VoiceWaveState,
} from "../../../../../matter/island/voiceWave";

export type VoiceWaveMobileMode =
  | "idle"
  | "listening"
  | "hearing"
  | "thinking"
  | "speaking"
  | "muted"
  | "error";

const STATE_BY_MODE: Record<VoiceWaveMobileMode, VoiceWaveState> = {
  idle: "idle",
  listening: "listening",
  hearing: "listening",
  thinking: "thinking",
  speaking: "speaking",
  muted: "idle",
  error: "error",
};

/** What the page needs to draw; sent whenever it changes. The level goes apart from it. */
export interface VoiceWavePageState {
  readonly state: VoiceWaveState;
  readonly onDark: boolean;
  /** Draws one settled frame and stops, so a wave nobody can use costs no GPU. */
  readonly still: boolean;
}

export function voiceWavePageState(input: {
  readonly mode: VoiceWaveMobileMode;
  readonly active: boolean;
  readonly reducedMotion: boolean;
  readonly dark: boolean;
}): VoiceWavePageState {
  return {
    state: STATE_BY_MODE[input.mode],
    onDark: input.dark,
    still: !input.active || input.reducedMotion,
  };
}

/** A level worth sending to the page: steps of 0.05, so a steady voice sends nothing. */
export function voiceWavePageLevel(level: number): number {
  "worklet";
  return Math.round(Math.min(1, Math.max(0, level)) * 20) / 20;
}

export const VOICE_WAVE_MESSAGE_READY = "voice-wave-ready";
export const VOICE_WAVE_MESSAGE_FAILED = "voice-wave-webgl-failed";

/**
 * The page draws the shader the Mac, web and Island draw. Its script repeats `createMotion` from
 * `matter/island/voiceWave.ts` in short, because Hermes keeps no source to embed. `set(state)` and
 * `level(value)` on `window.__voiceWave` drive it.
 */
export function buildVoiceWaveHtml(): string {
  const script = `(function(){
function post(type){try{window.ReactNativeWebView.postMessage(JSON.stringify({type:type}));}catch(e){}}
var canvas=document.getElementById("c"),gl=null;
try{gl=canvas.getContext("webgl",{alpha:true,premultipliedAlpha:true,antialias:false});}catch(e){gl=null;}
if(!gl){post(${JSON.stringify(VOICE_WAVE_MESSAGE_FAILED)});return;}
var program=gl.createProgram();
[[gl.VERTEX_SHADER,${JSON.stringify(VOICE_WAVE_VERT)}],[gl.FRAGMENT_SHADER,${JSON.stringify(VOICE_WAVE_FRAG)}]].forEach(function(part){
  var shader=gl.createShader(part[0]);gl.shaderSource(shader,part[1]);gl.compileShader(shader);gl.attachShader(program,shader);
});
gl.bindAttribLocation(program,0,"aPos");gl.linkProgram(program);
if(!gl.getProgramParameter(program,gl.LINK_STATUS)){post(${JSON.stringify(VOICE_WAVE_MESSAGE_FAILED)});return;}
gl.useProgram(program);
gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
function at(name){return gl.getUniformLocation(program,name);}
var U={frame:at("uFrame"),states:at("uStates"),voice:at("uVoice"),look:at("uLook"),trail:at("uTrail")};
var STATES=["idle","connecting","listening","thinking","speaking","error"];
var state={state:"idle",onDark:true,still:true},level=0,shown=null;
var weights=[0,0,0,0,0,0],speeds=[0,0,0,0,0,0],trail=new Float32Array(8),heard=[];
var clock=0,breath=0,since=0,travel=0,now=0,held=0,past=0,peak=0,trough=0,raf=0,timer=0,last=0;
function follow(from,to,up,down,dt){return from+(to-from)*(1-Math.exp(-(to>from?up:down)*dt));}
function step(dt){
  var voiced=state.state==="listening"||state.state==="speaking";
  peak=follow(peak,level,60,0.8,dt);trough=Math.min(follow(trough,level,1.2,30,dt),0.8*peak);
  var beat=peak>0?Math.min(1,Math.max(0,(level-trough)/(peak-trough))):0;
  var goal=voiced?Math.min(1,Math.max(0,(level-0.02)/0.06))*(0.14+0.86*Math.pow(level,0.72))*(0.35+0.65*beat):0;
  var rest=state.state==="idle"||state.state==="error",settle=state.still||shown===null,moving=false;
  since=rest||state.still?1.2:shown===state.state?since+dt:0;
  shown=state.state;
  if(state.still){travel=0.4;now=held=past=state.state==="speaking"?0.45:0;heard=[];trail.fill(past);}
  else{
    clock+=dt;if(!rest)breath+=dt;
    now=follow(now,goal,42,11,dt);held=follow(held,goal,14,3.2,dt);past=follow(past,now,45,45,dt);
    if(!rest)travel=(travel+dt*(0.75+0.9*now))%2;
    heard.unshift({at:clock,level:past});
    while(heard.length>2&&heard[heard.length-2].at<clock-0.6)heard.pop();
    for(var node=0,i=0;node<8;node++){
      var when=clock-node/7*0.6;
      while(i<heard.length-1&&heard[i+1].at>when)i++;
      var newer=heard[i],older=heard[i+1]||newer;
      var part=newer.at>older.at?(newer.at-when)/(newer.at-older.at):0;
      trail[node]=newer.level+(older.level-newer.level)*Math.min(1,Math.max(0,part));
    }
  }
  STATES.forEach(function(name,index){
    var target=name===state.state?1:0,decay=Math.exp(-16*dt),off=weights[index]-target,push=speeds[index]+16*off;
    weights[index]=settle?target:target+(off+push*dt)*decay;
    speeds[index]=settle?0:(speeds[index]-16*push*dt)*decay;
    if(Math.abs(weights[index]-target)>0.002)moving=true;
  });
  return state.still||(rest&&!moving&&held<0.002&&now<0.002);
}
function frame(time){
  raf=0;
  var settled=step(last===0?1/30:Math.min(0.1,Math.max(0,(time-last)/1000)));
  var scale=Math.min(window.devicePixelRatio||1,2),width=window.innerWidth||1,height=window.innerHeight||1;
  var pxW=Math.max(1,Math.round(width*scale)),pxH=Math.max(1,Math.round(height*scale));
  if(canvas.width!==pxW||canvas.height!==pxH){canvas.width=pxW;canvas.height=pxH;}
  gl.viewport(0,0,pxW,pxH);
  gl.uniform4f(U.frame,width,height,scale,breath);
  gl.uniform4f(U.states,weights[0],weights[1],weights[2],weights[3]);
  gl.uniform4f(U.voice,weights[4],weights[5],now,held);
  gl.uniform3f(U.look,state.onDark?1:0,since,travel);
  gl.uniform4fv(U.trail,trail);
  gl.drawArrays(gl.TRIANGLES,0,3);
  last=settled?0:time;
  if(!settled)timer=setTimeout(function(){timer=0;wake();},26);
}
function wake(){
  if(document.hidden){if(raf)cancelAnimationFrame(raf);clearTimeout(timer);raf=0;timer=0;last=0;}
  else if(!raf&&!timer)raf=requestAnimationFrame(frame);
}
window.__voiceWave={
  set:function(next){state=next;wake();},
  level:function(next){level=next;if(!state.still)wake();}
};
window.addEventListener("resize",wake);
document.addEventListener("visibilitychange",wake);
post(${JSON.stringify(VOICE_WAVE_MESSAGE_READY)});
})();`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><style>html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:transparent;}canvas{display:block;width:100%;height:100%;background:transparent;}</style></head><body><canvas id="c"></canvas><script>${script}</script></body></html>`;
}
