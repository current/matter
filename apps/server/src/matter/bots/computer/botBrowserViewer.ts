// The viewer runs without the web app in both a remote iframe and the native phone web view.
export const browserChrome = `
<style>
#nav{display:flex;align-items:center;gap:3px;border-bottom:1px solid var(--rule);padding:5px 7px}
#nav button,#nav select,#site{border-radius:7px;height:30px;min-height:30px;min-width:30px;color:inherit;line-height:1}
#nav button{padding:0 5px}#nav button:enabled:hover{background:var(--track)}
#nav select,#site{min-width:0;font:inherit;background:var(--selected);border:1px solid var(--rule);font-size:13px;padding:0 7px}
#site{box-sizing:border-box;width:100%;text-overflow:ellipsis}
#nav form{flex:1;min-width:0}
#nav select{max-width:30vw;text-overflow:ellipsis;direction:ltr}
#origin{font-size:12px;max-width:24vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;opacity:.74;padding:0 5px}
#nav output{font-size:12px;color:light-dark(#a52222,#ffab9c)}
#screen>div:first-child{position:absolute;inset:0;display:flex;align-items:safe center;justify-content:safe center;overflow:auto}
#screen canvas{display:block;flex:none;touch-action:none;background:white;outline:none}
#bot-pointer{position:absolute;top:0;left:0;width:0;height:0;pointer-events:none;user-select:none}
#bot-pointer svg{position:absolute;left:-2px;top:-2px;fill:#151515;stroke:white;stroke-width:1.5;stroke-linejoin:round;filter:drop-shadow(0 1px 1.5px #0008)}
#bot-click{position:absolute;inset:-15px;border:2px solid #0a84ff;border-radius:50%;box-shadow:0 0 0 1px #fffc,0 1px 4px #0004;opacity:0}
#empty{position:absolute;inset:0;display:grid;place-items:center;background:var(--bar);pointer-events:none;font-size:14px;opacity:.96}
@media(pointer:coarse){#nav button,#nav select{height:38px;min-width:34px}#site{font-size:16px;height:38px}}
@media(max-width:720px){
#nav:has(#tabs:disabled:not([hidden])) :is(form,button){display:none}
#nav #tabs:disabled{flex:1;max-width:100%;opacity:1;appearance:none;text-align:center;background:transparent;border-color:transparent}
}
@media(max-width:420px){#forward{display:none}}
</style>
<nav id="nav">
<button id="back"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20"><path d="M13 3 6 10l7 7"/></svg></button>
<button id="forward"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20"><path d="m7 3 7 7-7 7"/></svg></button>
<button id="reload"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20"><path d="M16 8a6.5 6.5 0 1 0 .2 4m0-9v5h-5"/></svg></button>
<form><input id="site" placeholder="https://" autocomplete="off" autocapitalize="none" spellcheck="false" inputmode="url" enterkeyhint="go"></form>
<output id="problem" hidden>!</output>
<span id="origin" hidden></span><select id="tabs" hidden></select>
<button id="new"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20"><path d="M10 3v14M3 10h14"/></svg></button>
<button id="close"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20"><path d="m5 5 10 10M5 15 15 5"/></svg></button>
</nav>
<span id="bot-pointer" aria-hidden="true" hidden><span id="bot-click"></span>
<svg width="19" height="24" viewBox="0 0 19 24"><path d="M2 2v17l4.4-4.2 3.3 7.3 3.8-1.7-3.3-7.1H17Z"/></svg>
</span>`;

export const browserScript = String.raw`
function tabOrigin(origin){
  if(!Number.isSafeInteger(origin)||origin<0)return "";
  if(origin===0)return params.get("mainChat") || "Main";
  return (params.get("topic") || "Chat")+" "+origin;
}
function tabLabels(tabs,blank){
  const counts=new Map();
  const labels=tabs.map(({host,title,origin})=>{
    const site=host.length>26?"…"+host.slice(-25):host || blank;
    const chat=tabOrigin(origin);
    const name=chat ? chat+" · "+site : site;
    const label=title?name+" · \u2068"+title+"\u2069":name;
    counts.set(label,(counts.get(label)||0)+1);
    return label;
  });
  return labels.map((label,i)=>counts.get(label)>1?(i+1)+" · "+label:label);
}
class BrowserView extends EventTarget {
  constructor(element,url){
    super();
    const get=id=>document.getElementById(id);
    const socket=new WebSocket(url);
    const nav=get("nav"), site=get("site"), tabs=get("tabs"), origin=get("origin"), problem=get("problem");
    const scroll=document.createElement("div"), canvas=document.createElement("canvas");
    const blank=document.createElement("div");
    blank.id="empty";
    blank.textContent=params.get("new") || "New tab";
    for(const control of nav.querySelectorAll("button,input,select"))control.disabled=true;
    const marker=get("bot-pointer"), ring=get("bot-click");
    element.append(scroll,blank,marker);
    scroll.append(canvas);
    canvas.width=1280;canvas.height=800;
    canvas.tabIndex=0;
    const ctx=canvas.getContext("2d",{alpha:false});
    let active, host="", ready=false, painted=false, painting=0, pointer=null;
    let revision=0, paintedRevision=0, botPoint, fade, pulse;
    const reducedMotion=window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const clearBotPointer=()=>{
      botPoint=null;
      marker.hidden=true;
      fade?.cancel();
      pulse?.cancel();
    };
    this.clearBotPointer=clearBotPointer;
    // The canvas parent must stay the scroller. Keep the marker outside its scroll bounds.
    const positionBotPointer=()=>{
      if(!botPoint)return;
      const box=canvas.getBoundingClientRect(), bounds=element.getBoundingClientRect();
      const x=box.left-bounds.left+botPoint.x*box.width/canvas.width;
      const y=box.top-bounds.top+botPoint.y*box.height/canvas.height;
      const width=scroll.clientWidth, height=scroll.clientHeight;
      marker.hidden=!box.width || !box.height || x<0 || y<0 || x>=width || y>=height;
      const flipX=width-x<18?-1:1, flipY=height-y<23?-1:1;
      marker.style.transform="translate("+x+"px,"+y+"px) scale("+flipX+","+flipY+")";
    };
    const showBotPointer=({phase,active:id,revision:target,x,y})=>{
      if(phase==="clear")return clearBotPointer();
      if(!this.viewOnly || document.hidden || !painted || !revision || paintedRevision!==revision ||
        !Number.isSafeInteger(id) || id<=0 || id!==active || target!==revision || (phase!=="move" && phase!=="click") ||
        !Number.isFinite(x) || x<0 || x>=canvas.width || !Number.isFinite(y) || y<0 || y>=canvas.height)return;
      botPoint={x,y};
      positionBotPointer();
      fade?.cancel();
      pulse?.cancel();
      const reduced=reducedMotion?.matches;
      if(phase==="click"){
        pulse=ring.animate(reduced ? [{opacity:1},{opacity:1}] : [
          {opacity:1,transform:"scale(.65)"},{opacity:0,transform:"scale(1.25)"}
        ],{duration:420,easing:"ease-out"});
      }
      fade=marker.animate([{opacity:1},{opacity:0}],{delay:1200,duration:reduced?0:180,fill:"forwards"});
      fade.onfinish=event=>{if(event.target===fade)clearBotPointer()};
    };
    scroll.addEventListener("scroll",positionBotPointer);
    window.addEventListener("blur",clearBotPointer);
    window.addEventListener("pagehide",clearBotPointer);
    document.addEventListener("visibilitychange",clearBotPointer);
    const fit=()=>{
      const factor=this.scaleViewport?Math.min(element.clientWidth/canvas.width,element.clientHeight/canvas.height):1;
      canvas.style.width=canvas.width*factor+"px";
      canvas.style.height=canvas.height*factor+"px";
      positionBotPointer();
    };
    new ResizeObserver(fit).observe(element);
    this.fit=fit;
    const say=(payload)=>{
      if(socket.readyState===1) socket.send(JSON.stringify(payload));
    };
    const send=(type,fields={})=>{
      if(!this.viewOnly) say({type,id:active,...fields});
    };
    this.sendPhoneText=request=>{
      if(this.viewOnly || socket.readyState!==1 || !this.phoneRevision || request.revision!==this.phoneRevision)return false;
      say(request);
      return true;
    };
    const fail=()=>{problem.hidden=false;problem.textContent="⚠";};
    socket.addEventListener("close",()=>{
      clearBotPointer();
      paintedRevision=0;
      painting++;
      pointer=null;
      tabs.replaceChildren();
      tabs.hidden=true;
      origin.textContent="";
      origin.hidden=true;
      site.value=host="";
      this.dispatchEvent(new Event("disconnect"));
    });
    socket.addEventListener("message",async event=>{
      if(typeof event.data!=="string"){
        const current=painting, frameRevision=revision;
        const img=new Image();
        const uri=URL.createObjectURL(event.data);
        try {
          img.src=uri;
          await img.decode();
          if(current===painting){
            ctx.drawImage(img,0,0,canvas.width,canvas.height);
            if(!painted)cancelGesture();
            painted=true;
            paintedRevision=frameRevision;
            if(!ready){ready=true;this.dispatchEvent(new Event("connect"));}
          }
        } catch {fail()}
        finally {URL.revokeObjectURL(uri);say({type:"ack"})}
        return;
      }
      const response=JSON.parse(event.data);
      if(response.type==="pointer")return showBotPointer(response);
      if(response.type==="problem"){fail();return;}
      if(response.type==="phoneResult"){this.phoneResult?.(response);return;}
      if(response.type!=="tabs") return;
      const changed=active!==response.active;
      if(changed){
        cancelGesture();
        pointer=null;
        painted=false;
        painting++;
        ctx.clearRect(0,0,canvas.width,canvas.height);
        active=response.active;
      }
      const current=response.tabs.find(tab=>tab.id===active);
      host=current?.host || "";
      const nextRevision=active && host && Number.isSafeInteger(response.revision) && response.revision>0 ? response.revision : 0;
      if(changed || revision!==nextRevision){
        clearBotPointer();
        paintedRevision=0;
        revision=nextRevision;
      }
      if(phoneText && revision!==this.phoneRevision){
        this.phoneRevision=revision;
        this.dispatchEvent(new Event("phoneTarget"));
      }
      blank.hidden=Boolean(host);
      problem.hidden=true;
      if(changed || document.activeElement!==site) site.value=host;
      const labels=tabLabels(response.tabs,blank.textContent);
      tabs.replaceChildren(...response.tabs.map((tab,i)=>new Option(labels[i],String(tab.id),false,tab.id===active)));
      tabs.hidden=response.tabs.length<2;
      origin.textContent=tabOrigin(current?.origin);
      origin.hidden=!tabs.hidden || !origin.textContent;
      for(const control of nav.querySelectorAll("button,input,select")){
        control.disabled=this.viewOnly || (!active && control.id!=="new");
      }
      if((!active || !host) && !ready){ready=true;this.dispatchEvent(new Event("connect"));}
    });
    const strings={back:"Back",forward:"Forward",reload:"Reload",site:"Web address",tabs:"Tabs",new:"New tab",close:"Close tab",problem:"Could not complete the action."};
    for(const [id,label] of Object.entries(strings)){
      const item=get(id);
      item.setAttribute("aria-label",item.title=params.get(id)||label);
    }
    const navigate=(type,fields)=>{
      cancelGesture();
      send(type,fields);
    };
    for(const id of ["back","forward","reload","new","close"])get(id).onclick=()=>navigate(id);
    tabs.onchange=()=>navigate("select",{id:Number(tabs.value)});
    site.onfocus=()=>site.select();
    site.onkeydown=event=>{if(event.key==="Escape"){site.value=host;site.blur()}};
    site.form.onsubmit=event=>{
      event.preventDefault();
      const address=site.value.trim();
      if(!address)return;
      navigate("go",{address:address.includes("://")?address:"https://"+address});
      canvas.focus({preventScroll:true});
    };
    const point=(event,button,extra={})=>{
      if(this.viewOnly)return;
      const box=canvas.getBoundingClientRect();
      const x=Math.min(1279,Math.max(0,(event.clientX-box.left)*1280/box.width));
      const y=Math.min(799,Math.max(0,(event.clientY-box.top)*800/box.height));
      send("point",{button,x,y,...extra});
    };
    this.trackpadPoint=(button,x,y,extra)=>{
      if(!active || !painted || pointer)return;
      if((button==="tap" || button==="right") && document.activeElement===site)canvas.focus({preventScroll:true});
      send("point",{button,x,y,...extra});
    };
    this.cancelTouch=()=>{if(pointer?.touch)pointer=null};
    canvas.onpointerdown=event=>{
      if(this.viewOnly || padActive || event.button!==0 || pointer)return;
      event.preventDefault();
      canvas.focus({preventScroll:true});
      canvas.setPointerCapture(event.pointerId);
      pointer={x:event.clientX,y:event.clientY,moved:false,id:event.pointerId,touch:event.pointerType==="touch"};
      if(!pointer.touch)point(event,"down");
    };
    canvas.onpointermove=event=>{
      if(!pointer || pointer.id!==event.pointerId)return;
      if(event.pointerType==="touch"){
        const dx=pointer.x-event.clientX,dy=pointer.y-event.clientY;
        if(!pointer.moved && Math.hypot(dx,dy)<5)return;
        pointer.moved=true;pointer.x=event.clientX;pointer.y=event.clientY;
        point(event,"wheel",{dx,dy});
      } else point(event,"move");
    };
    canvas.onpointerup=canvas.onpointercancel=event=>{
      if(!pointer || pointer.id!==event.pointerId)return;
      if(event.pointerType!=="touch")point(event,"up");
      else if(!pointer.moved && event.type==="pointerup")point(event,"tap");
      pointer=null;
    };
    canvas.onwheel=event=>{
      if(this.viewOnly || padActive)return;
      event.preventDefault();
      const scale=event.deltaMode===1?16:event.deltaMode===2?800:1;
      point(event,"wheel",{dx:event.deltaX*scale,dy:event.deltaY*scale});
    };
    canvas.onpaste=event=>{
      if(this.viewOnly || phoneText)return;
      const value=event.clipboardData?.getData("text/plain");
      if(!value)return;
      event.preventDefault();
      if(value.length<=8192)send("text",{value});else fail();
    };
    canvas.onkeydown=event=>{
      if(this.viewOnly || event.isComposing || event.altKey)return;
      const key=event.key;
      if(event.metaKey || event.ctrlKey){
        if(!/^[az]$/i.test(key))return;
        send("key",{key:"ControlOrMeta+"+(event.shiftKey?"Shift+":"")+key.toUpperCase()});
      }else if([...key].length===1)send("text",{value:key});
      else if(/^(Enter|Escape|Backspace|Tab|Delete|Home|End|PageUp|PageDown|ArrowUp|ArrowDown|ArrowLeft|ArrowRight)$/.test(key)){
        send("key",{key:(event.shiftKey && (key==="Tab"||key==="Enter")?"Shift+":"")+key});
      }else return;
      event.preventDefault();
    };
    this.sendKey=(code,key)=>key?send("key",{key}):send("text",{value:String.fromCodePoint(code&0xffffff)});
  }
  set viewOnly(value){this.watching=value;if(!value)this.clearBotPointer();}
  get viewOnly(){return this.watching;}
  set scaleViewport(value){this.scaled=value;this.fit();}
  get scaleViewport(){return this.scaled;}
}
`;
