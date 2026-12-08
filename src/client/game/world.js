/**
 * The Old Gate, as a module.
 *
 * This is the standalone build's renderer and game loop, unchanged in spirit:
 * the only edits are that three.js and gsap are imported rather than taken off
 * a CDN (a Devvit web view cannot reach one), the level list arrives from the
 * caller, and solving a level calls back instead of only drawing a card.
 *
 * It expects the markup in index.html / editor.html to already be in the page.
 */
import * as THREE from 'three';
import gsap from 'gsap';
import { GRID_W, EDITABLE_Z0, MAX_ROWS } from '../../shared/rules.js';
import { sfx, audio } from './audio.js';
import './mobile.css';

/**
 * @param {{
 *   levels: any[],
 *   startIndex?: number,
 *   saveKey?: string,
 *   onReady?: () => void,
 *   onSolved?: (r: {index:number, level:any, steps:number, moves:string[]}) =>
 *     ({title?:string, text?:string, button?:string} | void),
 *   onPanelButton?: (r: {index:number, moves:string[]}) => boolean | void,
 * }} opts
 */
export function startGame(opts){
const TAU=Math.PI*2;
const K=1.4;   // tiles are K times wider than before; characters and props keep their size
const reduce=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
/* Phones draw this scene twice a frame (once more for the water's reflection)
   on top of a shadow pass, so the heavy settings are turned down for them.
   A coarse test is the right one here: it is about GPU budget, not features. */
const LOW=(navigator.maxTouchPoints>0&&Math.min(screen.width,screen.height)<=820)||window.innerWidth<620;
function rng(s){return()=>{s|=0;s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}

/* ---------- renderer, camera, lights ---------- */
const cvs=document.getElementById('gl');
const renderer=new THREE.WebGLRenderer({canvas:cvs,antialias:true,alpha:true,powerPreference:'high-performance'});
renderer.setPixelRatio(Math.min(LOW?1.6:2,window.devicePixelRatio||1));
renderer.outputEncoding=THREE.sRGBEncoding;
renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
const scene=new THREE.Scene();
const T=new THREE.Vector3(3.9*K,0.3,2.6*K);
let VS=1;   // view zoom, changes with the level
const PAN=new THREE.Vector3();let EZ=1;   // the builder's own pan and zoom on top of the level's framing
const V=new THREE.Vector3(1,1,1).normalize(),Rv=new THREE.Vector3(1,0,-1).normalize(),Uv=new THREE.Vector3(-1,2,-1).normalize();
const cam=new THREE.OrthographicCamera(-10,10,10,-10,-100,200);
cam.position.copy(T).addScaledVector(V,40);cam.lookAt(T);
const atScreen=(sx,sy,d)=>new THREE.Vector3().copy(T).addScaledVector(Rv,sx).addScaledVector(Uv,sy).addScaledVector(V,d||0);

scene.add(new THREE.HemisphereLight(0xbfe3ff,0x9fc46c,.5));
scene.add(new THREE.AmbientLight(0xfff2dd,.04));
const sun=new THREE.DirectionalLight(0xfff0d0,.62);
sun.position.copy(T).add(new THREE.Vector3(3,15,10));sun.target.position.copy(T);
sun.castShadow=true;sun.shadow.mapSize.set(LOW?1024:2048,LOW?1024:2048);
Object.assign(sun.shadow.camera,{left:-15,right:15,top:15,bottom:-15,near:1,far:60});
sun.shadow.bias=-.0006;sun.shadow.normalBias=.03;
scene.add(sun,sun.target);

/* ---------- toon material + ink outlines ---------- */
const gm=(()=>{const d=new Uint8Array([120,170,215,242,255]);const t=new THREE.DataTexture(d,d.length,1,THREE.LuminanceFormat);t.minFilter=t.magFilter=THREE.NearestFilter;t.generateMipmaps=false;t.needsUpdate=true;return t;})();
const mat=o=>new THREE.MeshToonMaterial(Object.assign({gradientMap:gm},o));
const outMats={};
const GHOST_OL=0x8fd6ff;   // the ghost is outlined in cold light instead of ink
const outMat=h=>outMats[h]||(outMats[h]=h===GHOST_OL
  ?new THREE.MeshBasicMaterial({color:0x4ea8dd,side:THREE.BackSide,transparent:true,opacity:.7,depthWrite:false})
  :new THREE.MeshBasicMaterial({color:(h===0x120f16?new THREE.Color(h):new THREE.Color(h).lerp(new THREE.Color(0x9a6244),.85)),side:THREE.BackSide}));
function addOutline(mesh,t,hex){
  mesh.geometry.computeBoundingBox();
  const b=mesh.geometry.boundingBox,s=mesh.scale,c=b.getCenter(new THREE.Vector3());
  const sz=b.getSize(new THREE.Vector3());
  const k=new THREE.Vector3(1+2*t/(sz.x*s.x),1+2*t/(sz.y*s.y),1+2*t/(sz.z*s.z));
  const o=new THREE.Mesh(mesh.geometry,outMat(hex||0x3a2c33));
  o.scale.copy(k);o.position.set(c.x*(1-k.x),c.y*(1-k.y),c.z*(1-k.z));
  mesh.add(o);return o;
}

/* ---------- painted textures ---------- */
function tex(draw,size){
  const c=document.createElement('canvas');c.width=c.height=size||256;draw(c.getContext('2d'),c.width);
  const t=new THREE.CanvasTexture(c);t.encoding=THREE.sRGBEncoding;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=8;return t;
}
const G5=['#a6d85a','#7fc243','#5da83a','#c7e86a','#4d9a3a'];
const grassTex=tex((g,s)=>{
  const r=rng(1);
  const bg=g.createLinearGradient(0,0,s,s);bg.addColorStop(0,'#9ad85f');bg.addColorStop(1,'#8acd55');g.fillStyle=bg;g.fillRect(0,0,s,s);
  for(let i=0;i<46;i++){const x=r()*s,y=r()*s,rad=40+r()*80,gr=g.createRadialGradient(x,y,0,x,y,rad);gr.addColorStop(0,i%2?'rgba(216,242,134,.34)':'rgba(100,172,84,.2)');gr.addColorStop(1,'rgba(0,0,0,0)');g.fillStyle=gr;g.fillRect(x-rad,y-rad,rad*2,rad*2);}
  g.lineCap='round';g.lineWidth=3;
  for(let i=0;i<240;i++){const x=r()*s,y=r()*s,l=6+r()*9;g.strokeStyle=r()>.5?'rgba(208,240,128,.3)':'rgba(112,182,88,.2)';g.beginPath();g.moveTo(x,y);g.quadraticCurveTo(x+(r()-.5)*6,y-l*.6,x+(r()-.5)*8,y-l);g.stroke();}
});
const dirtTex=tex((g,s)=>{
  const r=rng(2);g.fillStyle='#b98c5e';g.fillRect(0,0,s,s);
  for(let i=0;i<80;i++){g.fillStyle=i%2?'rgba(255,225,170,.14)':'rgba(80,45,25,.14)';g.beginPath();g.ellipse(r()*s,r()*s,10+r()*40,5+r()*14,r()*3,0,TAU);g.fill();}
  g.lineCap='round';g.lineWidth=2;
  for(let i=0;i<300;i++){const x=r()*s,y=r()*s;g.strokeStyle=r()>.5?'rgba(255,230,180,.22)':'rgba(70,40,25,.25)';g.beginPath();g.moveTo(x,y);g.lineTo(x+(r()-.5)*30,y+(r()-.5)*5);g.stroke();}
  // grass fringe along the top
  for(let x=0;x<s;x+=6){g.fillStyle=['#a3d96b','#92cf5a','#b6e27e'][Math.floor(r()*3)];g.beginPath();g.ellipse(x,8+r()*6,8,9+r()*10,0,0,TAU);g.fill();}
});
function drawStone(g,s,glyph){
  const r=rng(glyph?7:3);g.fillStyle='#ecd9ac';g.fillRect(0,0,s,s);
  for(let i=0;i<90;i++){g.fillStyle=i%2?'rgba(255,248,214,.20)':'rgba(150,110,60,.12)';g.beginPath();g.ellipse(r()*s,r()*s,12+r()*44,8+r()*24,r()*3,0,TAU);g.fill();}
  g.strokeStyle='rgba(125,92,58,.55)';g.lineWidth=3;g.lineCap='round';
  g.beginPath();g.moveTo(0,s*.5);g.lineTo(s,s*.5+2);g.stroke();
  g.beginPath();g.moveTo(s*.36,0);g.lineTo(s*.38,s*.5);g.moveTo(s*.72,s*.5);g.lineTo(s*.7,s);g.stroke();
  for(let i=0;i<5;i++){const x=r()*s,y=r()*s;g.strokeStyle='rgba(110,80,50,.3)';g.lineWidth=1.6;g.beginPath();g.moveTo(x,y);g.lineTo(x+(r()-.5)*40,y+r()*30);g.stroke();}
  for(let i=0;i<10;i++){g.fillStyle='rgba(140,100,60,.14)';g.fillRect(r()*s,r()*s*.6,3+r()*6,30+r()*70);}
  if(glyph){g.strokeStyle='rgba(125,92,58,.8)';g.lineWidth=7;g.beginPath();g.arc(s/2,s/2,s*.2,0,TAU);g.stroke();g.beginPath();g.moveTo(s*.2,s/2);g.lineTo(s*.3,s/2);g.moveTo(s*.7,s/2);g.lineTo(s*.8,s/2);g.stroke();}
}
const stoneTex=tex((g,s)=>drawStone(g,s,false));
const glyphTex=tex((g,s)=>drawStone(g,s,true));
const archTex=stoneTex.clone();archTex.repeat.set(.5,.5);archTex.needsUpdate=true;
const rockTex=tex((g,s)=>{
  const r=rng(4);g.fillStyle='#8c7b69';g.fillRect(0,0,s,s);
  for(let i=0;i<90;i++){g.fillStyle=i%2?'rgba(190,170,140,.18)':'rgba(55,40,35,.2)';g.beginPath();g.ellipse(r()*s,r()*s,14+r()*50,8+r()*20,r()*3,0,TAU);g.fill();}
  g.lineCap='round';
  for(let i=0;i<260;i++){const x=r()*s,y=r()*s;g.strokeStyle=r()>.5?'rgba(235,215,180,.2)':'rgba(40,28,26,.28)';g.lineWidth=2;g.beginPath();g.moveTo(x,y);g.lineTo(x+(r()-.5)*14,y+10+r()*34);g.stroke();}
  for(let i=0;i<22;i++){g.fillStyle='rgba(120,180,60,.45)';g.beginPath();g.ellipse(r()*s,r()*s,5+r()*14,3+r()*8,0,0,TAU);g.fill();}
});
const waterTex=tex((g,s)=>{
  g.fillStyle='#8fd8e8';g.fillRect(0,0,s,s);const r=rng(5);
  for(let i=0;i<70;i++){const x=r()*s;g.fillStyle=r()>.5?'rgba(255,255,255,.55)':'rgba(60,160,200,.35)';g.fillRect(x,0,2+r()*6,s);}
  for(let i=0;i<30;i++){g.fillStyle='rgba(255,255,255,.5)';g.fillRect(r()*s,r()*s,2+r()*4,10+r()*40);}
});
waterTex.repeat.set(1,2);

/* ---------- materials ---------- */
const glyphCv=document.createElement('canvas');glyphCv.width=glyphCv.height=128;
const glyphTex2=new THREE.CanvasTexture(glyphCv);glyphTex2.encoding=THREE.sRGBEncoding;
function paintGlyph(fill){const g=glyphCv.getContext('2d');g.fillStyle=fill;g.fillRect(0,0,128,128);g.strokeStyle='rgba(120,70,30,.35)';g.lineWidth=7;g.lineCap='round';g.beginPath();g.arc(64,64,24,0,6.283);g.stroke();g.beginPath();g.moveTo(64,28);g.lineTo(64,16);g.moveTo(64,100);g.lineTo(64,112);g.stroke();glyphTex2.needsUpdate=true;}
paintGlyph('#f0c98a');
const grassMat=mat({color:0x4fbf3a}),dirtMat=mat({color:0xc98450}),stoneMat=mat({color:0xf0c98a}),glyphMat=mat({map:glyphTex2});
const archMat=mat({color:0xf6d8a0}),rockMat=mat({color:0xa97a66});
const mossMat=mat({color:0x7fe03c}),orangeMat=mat({color:0xf59a2f}),creamMat=mat({color:0xf0dfb2});
const woodMat=mat({color:0x7a5638}),bambooMat=mat({color:0x58c94a}),nodeMat=mat({color:0x4f8426});
const pathMat=mat({color:0xc9ae80}),leafMats=[0x2fb59a,0x45c8a6,0x23a088].map(c=>mat({color:c}));
const knobMat=mat({color:0xe4572e}),lampMat=mat({color:0xffc24a,emissive:0xff9a1a,emissiveIntensity:.7}),roofMat=mat({color:0xe4572e}),mushMat=mat({color:0xff5a5a});
const cloudMat=mat({color:0xffffff,emissive:0xc8e0ee,emissiveIntensity:.38});

/* ---------- pixel-art grass: mottled patches and little sprigs, same colour as before ---------- */
function makeGroundTex(kind){
  const S=192,PX=3,N=S/PX,c=document.createElement('canvas');c.width=c.height=S;const g=c.getContext('2d');
  const rnd=rng(kind==='snow'?17:kind==='asphalt'?23:7);
  const px=(x,y,r,gr,b)=>{g.fillStyle='rgb('+Math.round(r*255)+','+Math.round(gr*255)+','+Math.round(b*255)+')';g.fillRect(((x%N+N)%N)*PX,((y%N+N)%N)*PX,PX,PX);};
  const TAU2=Math.PI*2;
  for(let y=0;y<N;y++)for(let x=0;x<N;x++){
    const u=x/N,v=y/N;
    const n=Math.sin(TAU2*(2*u+.1))*Math.sin(TAU2*(2*v+.3))+.6*Math.sin(TAU2*(3*u+2*v+.2))+.4*Math.sin(TAU2*(5*u-4*v));
    if(kind==='snow'){ if(n>.7)px(x,y,1,1,1);else if(n<-.7)px(x,y,.8,.88,.97);else px(x,y,.92,.96,.99); }
    else if(kind==='asphalt'){ const q=rnd();px(x,y,...(q<.08?[.78,.78,.8]:q>.94?[.99,.99,1]:n>.9?[.95,.95,.97]:[.9,.9,.92])); }
    else px(x,y,...(n>.7?[1,1,1]:n<-.7?[.78,.78,.78]:[.9,.9,.9]));
  }
  if(kind==='snow'){
    for(let i=0;i<46;i++){const x=Math.floor(rnd()*N),y=Math.floor(rnd()*N);px(x,y,1,1,1);if(rnd()<.5)px(x+1,y,1,1,1);}
    for(let i=0;i<26;i++){const x=Math.floor(rnd()*N),y=Math.floor(rnd()*N);px(x,y,.7,.82,.95);px(x+1,y,.78,.88,.97);}
  }else if(kind==='asphalt'){
    for(let k=0;k<5;k++){let x=Math.floor(rnd()*N),y=Math.floor(rnd()*N);for(let i=0;i<9;i++){px(x,y,.68,.68,.72);x+=rnd()<.5?1:0;y+=rnd()<.5?1:(rnd()<.5?-1:0);}}
  }else{
    for(let i=0;i<70;i++){
      const x=Math.floor(rnd()*N),y=Math.floor(rnd()*N),v=rnd()<.6?1:.66;
      px(x,y,v,v,v);px(x-1,y-1,v,v,v);px(x+1,y-1,v,v,v);if(rnd()<.5)px(x,y-2,v,v,v);
    }
  }
  const t=new THREE.CanvasTexture(c);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.magFilter=THREE.NearestFilter;t.anisotropy=4;return t;
}
const grassPix=makeGroundTex('grass'),snowPix=makeGroundTex('snow'),asphaltPix=makeGroundTex('asphalt');
const groundU={value:grassPix};
grassMat.customProgramCacheKey=()=>'grass-tex';
grassMat.onBeforeCompile=sh=>{
  sh.uniforms.grassPix=groundU;
  sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vWP;varying vec3 vWN;')
    .replace('#include <beginnormal_vertex>','#include <beginnormal_vertex>\nvWN=normalize(mat3(modelMatrix)*objectNormal);')
    .replace('#include <begin_vertex>','#include <begin_vertex>\nvWP=(modelMatrix*vec4(transformed,1.)).xyz;');
  sh.fragmentShader=sh.fragmentShader.replace('#include <common>','#include <common>\nuniform sampler2D grassPix;varying vec3 vWP;varying vec3 vWN;')
    .replace('#include <map_fragment>','#include <map_fragment>\n{float tp=smoothstep(.6,.9,vWN.y);vec3 gt=texture2D(grassPix,vWP.xz/4.2).rgb*1.11;diffuseColor.rgb*=mix(vec3(1.),gt,tp);}');
};
const fringeMat=mat({color:0x4fbf3a});
const FRINGE_GEO=new THREE.SphereGeometry(.075,9,7);FRINGE_GEO.scale(1/K,.8,1/K);   // soft little puffs, like the clouds
/* a ragged fringe of grass blades along every open edge of the walkable tiles */
let baseFringe=null,levelFringe=null;
function grassFringe(tiles,parent,seed){
  const r=rng(seed),at=new Map(tiles.map(t=>[t.x+','+t.z,t]));
  const list=[];
  tiles.forEach(t=>{
    [[0,-1],[1,0],[0,1],[-1,0]].forEach(([dx,dz])=>{
      const nb=at.get((t.x+dx)+','+(t.z+dz));
      if(nb&&nb.h>=t.h-.01)return;
      for(let i=0;i<9;i++){
        const f=(i+.2+r()*.6)/9,ex=dx===0?t.x+f:t.x+(dx>0?1:0)+(r()-.5)*.04,ez=dz===0?t.z+f:t.z+(dz>0?1:0)+(r()-.5)*.04;
        list.push({x:ex-dx*.1,y:t.h-.03,z:ez-dz*.1,s:.8+r()*.8});
      }
    });
  });
  if(!list.length)return null;
  const m=new THREE.InstancedMesh(FRINGE_GEO,fringeMat,list.length),col=new THREE.Color();
  list.forEach((b,i)=>{dummy.position.set(b.x,b.y,b.z);dummy.rotation.set(0,0,0);dummy.scale.set(b.s,b.s*.85,b.s);dummy.updateMatrix();m.setMatrixAt(i,dummy.matrix);col.setScalar(.88+r()*.3);m.setColorAt(i,col);});
  m.instanceMatrix.needsUpdate=true;m.instanceColor.needsUpdate=true;parent.add(m);return m;
}

/* ---------- world ---------- */
const world=new THREE.Group();world.scale.set(K,1,K);scene.add(world);
const MOSS_OL=0x4f7d1f,STONE_OL=0x7a6445;

function bevelBox(w,h,d,b){
  const sh=new THREE.Shape(),x=(w-2*b)/2,z=(d-2*b)/2;
  sh.moveTo(-x,-z);sh.lineTo(x,-z);sh.lineTo(x,z);sh.lineTo(-x,z);sh.lineTo(-x,-z);
  const g=new THREE.ExtrudeGeometry(sh,{depth:h-2*b,bevelEnabled:true,bevelThickness:b,bevelSize:b,bevelSegments:3,curveSegments:1,steps:1});
  g.rotateX(-Math.PI/2);g.center();
  const p=g.attributes.position,n=g.attributes.normal,uv=g.attributes.uv;
  for(let i=0;i<p.count;i++){
    const px=p.getX(i),py=p.getY(i),pz=p.getZ(i),ny=Math.abs(n.getY(i)),nx=Math.abs(n.getX(i));
    if(ny>=nx&&ny>.4)uv.setXY(i,px/w+.5,pz/d+.5);else if(nx>.4)uv.setXY(i,pz/d+.5,py/h+.5);else uv.setXY(i,px/w+.5,py/h+.5);
  }
  uv.needsUpdate=true;return g;
}
const dummy=new THREE.Object3D();
function instanced(geo,mats,list,olHex,olT,size){
  const m=new THREE.InstancedMesh(geo,mats,list.length);
  const o=olHex!=null?new THREE.InstancedMesh(geo,outMat(olHex),list.length):null;
  const col=new THREE.Color();
  list.forEach((it,i)=>{
    dummy.position.set(it.x,it.y,it.z);dummy.rotation.set(it.rx||0,it.ry||0,it.rz||0);dummy.scale.setScalar(it.s||1);dummy.updateMatrix();
    m.setMatrixAt(i,dummy.matrix);
    col.setHSL(0,0,it.l==null?1:it.l);m.setColorAt(i,col);
    if(o){const k=new THREE.Matrix4().makeScale(1+2*olT/size[0],1+2*olT/size[1],1+2*olT/size[2]);o.setMatrixAt(i,dummy.matrix.clone().multiply(k));}
  });
  m.castShadow=m.receiveShadow=true;m.instanceMatrix.needsUpdate=true;if(m.instanceColor)m.instanceColor.needsUpdate=true;
  world.add(m);if(o){o.instanceMatrix.needsUpdate=true;world.add(o);}
  return m;
}


/* ---------- layout: three slabs ---------- */
const FT=[];for(let x=0;x<2;x++)for(let z=2;z<4;z++)FT.push([x,z]);for(let x=2;x<7;x++)FT.push([x,3]);
const MT=[[2,2],[3,2],[4,2],[5,2]];
const RT=[[3,1],[4,1],[5,1],[6,1],[7,1]];
const slabs=[{t:FT,top:0},{t:MT,top:.5},{t:RT,top:1}];
const topOf={};slabs.forEach(sl=>sl.t.forEach(([x,z])=>topOf[x+','+z]=sl.top));
{
  const rects=[[0,2,2,4,0],[2,3,7,4,0],[2,2,6,3,.5],[3,1,8,2,1]];  // x0,z0,x1,z1,top
  rects.forEach(([x0,z0,x1,z1,top])=>{
    const w=x1-x0,d=z1-z0,cx=(x0+x1)/2,cz=(z0+z1)/2;
    const bh=top+1.9;
    const body=new THREE.Mesh(bevelBox(w-.04,bh,d-.04,.12),dirtMat);body.position.set(cx,top-.2-bh/2,cz);body.castShadow=body.receiveShadow=true;world.add(body);addOutline(body,.03,0xb07a50);
    const cap=new THREE.Mesh(bevelBox(w+.05,.34,d+.05,.15),grassMat);cap.position.set(cx,top-.17,cz);cap.castShadow=cap.receiveShadow=true;world.add(cap);addOutline(cap,.03,0x4f9a2a);
  });
}
function underRock(x0,x1,z0,z1,yTop,depth,seed){
  const w=x1-x0,d=z1-z0;
  const geo=new THREE.BoxGeometry(w,6,d,Math.max(6,Math.round(w*4)),14,Math.max(6,Math.round(d*4)));
  const p=geo.attributes.position,r=rng(seed),ph=[r()*6,r()*6,r()*6];
  for(let i=0;i<p.count;i++){
    let x=p.getX(i),y=p.getY(i),z=p.getZ(i);
    const u=(3-y)/6,tp=1-.93*Math.pow(u,.75);
    const n=Math.sin(x*1.9+ph[0])*Math.cos(z*1.7+ph[1])+Math.sin(y*2.3+ph[2])*.6;
    const wob=u>.02?n*.16*Math.min(1,u*3):0;
    x=x*tp+wob*Math.sign(x||1)*.4;z=z*tp+wob*Math.sign(z||1)*.4;
    p.setXYZ(i,x+(x0+x1)/2,yTop-.02-u*depth+(u>.2?n*.12:0),z+(z0+z1)/2);
  }
  geo.computeVertexNormals();
  const m=new THREE.Mesh(geo,rockMat);m.castShadow=m.receiveShadow=true;world.add(m);addOutline(m,.05,0x3a2c33);
}
baseFringe=grassFringe(Object.keys(topOf).filter(k=>!['3,2','5,2'].includes(k)).map(k=>{const [x,z]=k.split(',').map(Number);return {x,z,h:topOf[k]};}),world,41);
underRock(2,7,3,4,-2,2.6,12);underRock(0,2,2,4,-2,2.8,13);underRock(2,6,2,3,-1.5,2.2,14);underRock(3,8,1,2,-2,2.6,15);
const vines=[];
{
  const r=rng(33);
  [[1.2,-2,4.02],[4.6,-2,4.02],[6.9,-2,4.02],[7.5,-2,2.02]].forEach(([x,y,z])=>{
    const g=new THREE.Group();g.position.set(x,y,z);g.scale.set(1/K,1,1/K);
    const len=1+r()*1.1;
    const st=new THREE.Mesh(new THREE.CylinderGeometry(.03,.04,len,5),mat({color:0x2f7a35}));st.position.y=-len/2;g.add(st);
    for(let k=0;k<4;k++){const l=new THREE.Mesh(new THREE.SphereGeometry(.11,8,6),mat({color:k%2?0x5fb04a:0x3f9a42}));l.scale.set(1.6,.5,1);l.position.set(k%2?.1:-.1,-len*(.15+k*.2),0);l.rotation.z=k%2?.5:-.5;g.add(l);}
    world.add(g);vines.push(g);
  });
}
function mossCap(x,y,z,sx,sz,seed){
  const r=rng(seed);
  const m=new THREE.Mesh(new THREE.SphereGeometry(.5,14,8),mossMat);m.scale.set(sx,.3,sz);m.position.set(x,y,z);m.castShadow=true;world.add(m);addOutline(m,.025,MOSS_OL);
  for(let i=0;i<2;i++){
    const d=new THREE.Mesh(new THREE.SphereGeometry(.1,8,6),mossMat);d.scale.set(1,1.8+r()*2.4,.55);d.position.set(x+(r()-.5)*sx*.8,y-.16-r()*.14,z+sz*.5*.82);d.castShadow=true;world.add(d);addOutline(d,.02,MOSS_OL);
  }
}
const bamboo=[];
{
  const AW=2.2,AH=2.7,HR=.6,HS=1.15,BY=.5;
  const sh=new THREE.Shape();sh.moveTo(-AW/2,0);sh.lineTo(AW/2,0);sh.lineTo(AW/2,AH);sh.lineTo(-AW/2,AH);sh.lineTo(-AW/2,0);
  const hole=new THREE.Path();hole.moveTo(-HR,0);hole.lineTo(-HR,HS);hole.absarc(0,HS,HR,Math.PI,0,true);hole.lineTo(HR,0);hole.lineTo(-HR,0);sh.holes.push(hole);
  const geo=new THREE.ExtrudeGeometry(sh,{depth:.78,bevelEnabled:true,bevelThickness:.06,bevelSize:.06,bevelSegments:2,curveSegments:32});
  const arch=new THREE.Mesh(geo,archMat);arch.position.set(4.5,BY,2.1);arch.castShadow=arch.receiveShadow=true;world.add(arch);
  addOutline(arch,.03,STONE_OL);
  mossCap(4.5,BY+AH+.04,2.5,1.5,.9,80);
  const gc=document.createElement('canvas');gc.width=4;gc.height=128;const gg=gc.getContext('2d');
  const gr=gg.createLinearGradient(0,0,0,128);gr.addColorStop(0,'#3d2f32');gr.addColorStop(.55,'#8a6a48');gr.addColorStop(1,'#ffe3a0');gg.fillStyle=gr;gg.fillRect(0,0,4,128);
  const gt=new THREE.CanvasTexture(gc);gt.encoding=THREE.sRGBEncoding;
  const back=new THREE.Mesh(new THREE.PlaneGeometry(HR*2,HS+HR),new THREE.MeshBasicMaterial({map:gt}));back.position.set(4.5,BY+(HS+HR)/2,2.3);world.add(back);
  [4.2,4.5,4.8].forEach(x=>{
    const dx=x-4.5,h=HS+Math.sqrt(Math.max(0,HR*HR-dx*dx))-.06;
    const g=new THREE.Group();g.position.set(x,BY,2.62);
    const pl=new THREE.Mesh(new THREE.CylinderGeometry(.075,.075,h,10),bambooMat);pl.position.y=h/2;pl.castShadow=true;g.add(pl);addOutline(pl,.022,0x3b6a1c);
    for(let k=1;k<4;k++){const n=new THREE.Mesh(new THREE.TorusGeometry(.078,.022,6,12),nodeMat);n.rotation.x=Math.PI/2;n.position.y=h*k/4;g.add(n);}
    world.add(g);bamboo.push(g);
  });
}
const treeList=[];const blossom=[0xe5617f,0xffb3c6,0xd44c70].map(c=>mat({color:c}));
function makeTree(x,y,z,sc,seed,height){
  const g=new THREE.Group();g.position.set(x,y,z);g.scale.set(sc/K,sc,sc/K);world.add(g);
  const trunk=new THREE.Mesh(new THREE.CylinderGeometry(.17,.3,height,9),mat({color:0x8a6a52}));trunk.position.y=height/2;trunk.castShadow=true;g.add(trunk);addOutline(trunk,.03,0x3a2c33);
  const canopy=new THREE.Group();canopy.position.y=height+.7;g.add(canopy);
  const r=rng(seed);
  for(let i=0;i<14;i++){
    const rad=.55+r()*.5,a=r()*TAU,d=Math.sqrt(r());
    const m=new THREE.Mesh(new THREE.IcosahedronGeometry(rad,1),leafMats[i%3]);
    m.position.set(Math.cos(a)*d*1.2,(r()-.3)*1.0+Math.sin(a)*d*.4,Math.sin(a)*d*1.0);
    m.castShadow=true;canopy.add(m);addOutline(m,.045/sc,0x3f8f68);
  }
  treeList.push(canopy);
}
makeTree(.5,0,1.9,.7,23,1.5);treeList[treeList.length-1].children.forEach((m,i)=>{if(m.isMesh)m.material=blossom[i%3];});makeTree(3.1,1,1.5,.8,24,1.5);makeTree(7.5,1,1.5,.68,25,1.8);
function stoneBlock(x,z,s,material,seed,ry){
  const g=new THREE.Group();g.position.set(x,s*.5,z);world.add(g);
  const m=new THREE.Mesh(bevelBox(s,s,s,.07),material);m.castShadow=m.receiveShadow=true;m.rotation.y=ry||0;g.add(m);addOutline(m,.03,STONE_OL);
  const cap=new THREE.Mesh(new THREE.SphereGeometry(.5,14,8),mossMat);cap.scale.set(s*1.02,.28,s*1.02);cap.position.y=s*.5+.02;cap.castShadow=true;g.add(cap);addOutline(cap,.022,MOSS_OL);
  return g;
}
const STONE_Y=.43;
{
  const r=rng(77),busy=new Set(['1,2','1,3','2,3','3,3','4,3','5,3','6,3','4,2']);
  const keys=Object.keys(topOf).filter(k=>!busy.has(k));
  const fl=[],tf=[];
  for(let i=0;i<30;i++){
    const k=keys[Math.floor(r()*keys.length)],[tx,tz]=k.split(',').map(Number),top=topOf[k];
    const x=tx+.15+r()*.7,z=tz+.15+r()*.7;
    if(i%3===0)fl.push({x,y:top+.2,z,c:['#fffdf5','#ffd84d','#9db8ff','#ffb0c8'][Math.floor(r()*4)]});
    else for(let j=0;j<3;j++)tf.push({x:x+(r()-.5)*.2,y:top+.14,z:z+(r()-.5)*.2,rx:(r()-.5)*.6,rz:(r()-.5)*.6});
  }
  const col=new THREE.Color();
  const fm=new THREE.InstancedMesh((()=>{const q=new THREE.SphereGeometry(.075,8,6);q.scale(1/K,1,1/K);return q;})(),new THREE.MeshToonMaterial({gradientMap:gm}),fl.length);
  fl.forEach((f,i)=>{dummy.position.set(f.x,f.y,f.z);dummy.rotation.set(0,0,0);dummy.scale.set(1,.8,1);dummy.updateMatrix();fm.setMatrixAt(i,dummy.matrix);col.set(f.c);fm.setColorAt(i,col);});
  world.add(fm);
  const tm=new THREE.InstancedMesh((()=>{const q=new THREE.SphereGeometry(.075,8,6);q.scale(1/K,.75,1/K);return q;})(),new THREE.MeshToonMaterial({gradientMap:gm}),tf.length);
  tf.forEach((f,i)=>{dummy.position.set(f.x,f.y+.05,f.z);dummy.rotation.set(f.rx,0,f.rz);dummy.scale.set(1,.8+((i*37)%10)/14,1);dummy.updateMatrix();tm.setMatrixAt(i,dummy.matrix);col.set(['#b9e07a','#a2d56c','#cbea8e'][i%3]);tm.setColorAt(i,col);});
  world.add(tm);
}



/* ---------- little details: blossoms, mushrooms, lantern, sparkles ---------- */
{
  const r=rng(5),keys=Object.keys(topOf).filter(k=>!['1,3','2,3','3,3','4,3','5,3','1,2','4,2','3,2','5,2'].includes(k));
  const spots=[];
  keys.forEach(k=>{const [tx,tz]=k.split(',').map(Number);const n=1+Math.floor(r()*2);for(let i=0;i<n;i++)spots.push({x:tx+.2+r()*.6,z:tz+.2+r()*.6,y:topOf[k]});});
  [[0,3],[6,3],[2,3],[5,2]].forEach(([tx,tz])=>{spots.push({x:tx+(tx===2?.15:.8),z:tz+.88,y:topOf[tx+','+tz]});});
  const cols=['#ff8fb0','#ffffff','#7fe0ff','#ffd24d','#ff8fb0'];
  const pet=new THREE.InstancedMesh((()=>{const q=new THREE.SphereGeometry(.11,10,8);q.scale(1/K,1,1/K);return q;})(),new THREE.MeshToonMaterial({gradientMap:gm}),spots.length*5);
  const cen=new THREE.InstancedMesh((()=>{const q=new THREE.SphereGeometry(.08,10,8);q.scale(1/K,1,1/K);return q;})(),new THREE.MeshToonMaterial({gradientMap:gm,color:0xffc933}),spots.length);
  const col=new THREE.Color();
  spots.forEach((f,i)=>{
    const c=cols[i%cols.length],ph=r()*6;
    for(let k=0;k<5;k++){const a=ph+k*TAU/5;dummy.position.set(f.x+Math.cos(a)*.13,f.y+.09,f.z+Math.sin(a)*.13);dummy.rotation.set(0,0,0);dummy.scale.set(1,.55,1);dummy.updateMatrix();pet.setMatrixAt(i*5+k,dummy.matrix);col.set(c);pet.setColorAt(i*5+k,col);}
    dummy.position.set(f.x,f.y+.14,f.z);dummy.scale.set(1,.7,1);dummy.updateMatrix();cen.setMatrixAt(i,dummy.matrix);
  });
  pet.castShadow=true;world.add(pet,cen);
}
function mushroom(x,y,z,s){
  const g=new THREE.Group();g.position.set(x,y,z);g.scale.set(s/K,s,s/K);world.add(g);
  const st=new THREE.Mesh(new THREE.CylinderGeometry(.09,.12,.22,10),mat({color:0xfff1d6}));st.position.y=.11;st.castShadow=true;g.add(st);addOutline(st,.02,0xc08a5a);
  const cap=new THREE.Mesh(new THREE.SphereGeometry(.22,14,10,0,TAU,0,Math.PI/2),mushMat);cap.position.y=.2;cap.castShadow=true;g.add(cap);addOutline(cap,.025,0xa83a3a);
  [[.1,.36,.08],[-.09,.33,.1],[.0,.4,-.1],[-.12,.28,-.06]].forEach(([a,b,c])=>{const d=new THREE.Mesh(new THREE.SphereGeometry(.035,8,6),mat({color:0xffffff}));d.position.set(a,b,c);d.scale.set(1,.5,1);g.add(d);});
}
mushroom(.25,0,2.3,1.0);mushroom(.62,0,2.2,.65);mushroom(7.3,1,1.7,.9);mushroom(2.3,.5,2.25,.8);
const lampGlow=(()=>{const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d'),gr=g.createRadialGradient(32,32,2,32,32,32);gr.addColorStop(0,'rgba(255,214,120,1)');gr.addColorStop(1,'rgba(255,214,120,0)');g.fillStyle=gr;g.fillRect(0,0,64,64);return new THREE.CanvasTexture(c);})();
{
  const g=new THREE.Group();g.position.set(6.55,1,1.35);g.scale.set(1/K,1,1/K);world.add(g);
  const post=new THREE.Mesh(new THREE.CylinderGeometry(.04,.05,.9,8),woodMat);post.position.y=.45;post.castShadow=true;g.add(post);addOutline(post,.02,0x6a3a22);
  const lamp=new THREE.Mesh(new THREE.SphereGeometry(.17,14,10),lampMat);lamp.position.y=.98;g.add(lamp);addOutline(lamp,.025,0xa8541a);
  const cap=new THREE.Mesh(new THREE.ConeGeometry(.2,.14,10),roofMat);cap.position.y=1.17;g.add(cap);addOutline(cap,.02,0x7a2a14);
  const gl=new THREE.Sprite(new THREE.SpriteMaterial({map:lampGlow,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,opacity:.8}));gl.scale.setScalar(1.3);gl.position.y=.98;g.add(gl);
  gsap.to(gl.material,{opacity:.4,duration:1.4,yoyo:true,repeat:-1,ease:'sine.inOut'});
}
const starTex=(()=>{const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d');g.fillStyle='#fff';g.beginPath();for(let i=0;i<8;i++){const a=i*Math.PI/4-Math.PI/2,r=i%2?5:28;g.lineTo(32+Math.cos(a)*r,32+Math.sin(a)*r);}g.closePath();g.fill();return new THREE.CanvasTexture(c);})();
const sparkles=[];
[[0.2,2.4,2],[7.8,2.6,2.6],[3.5,2.9,.6],[1.2,.8,4.6],[6.6,.6,4.4],[8.6,1.8,1],[-.6,1.6,3.2],[4.6,3.6,2.6]].forEach(([x,y,z],i)=>{
  const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:starTex,transparent:true,depthWrite:false,color:i%2?0xfff3a0:0xffffff}));sp.scale.setScalar(.34);sp.position.set(x,y,z);world.add(sp);sparkles.push(sp);
  gsap.to(sp.scale,{x:.1,y:.1,duration:1+i*.12,yoyo:true,repeat:-1,ease:'sine.inOut',delay:i*.25});
});

/* One rabbit, built twice. The sleeper is the real body; the ghost is that same body
   drawn as a spirit — same shape, same scarf, same face, only pale, see-through,
   floating a little off the grass and casting no shadow. */
function makeRabbit(kind){
  const ghost=kind==='ghost';
  const rab=new THREE.Group(),floatG=new THREE.Group(),breath=new THREE.Group(),body=new THREE.Group();
  rab.add(floatG);floatG.add(breath);breath.add(body);
  const m=ghost?mat({color:0xa8dcff,transparent:true,opacity:.66,emissive:0x1d3e5c}):mat({color:0x2a2631});
  const pink=ghost?mat({color:0xdff4ff,transparent:true,opacity:.5}):mat({color:0x6a4e78});
  const olc=ghost?GHOST_OL:0x120f16;
  const sph=(r,sx,sy,sz,x,y,z,material,ol)=>{const me=new THREE.Mesh(new THREE.SphereGeometry(r,24,16),material);me.scale.set(sx,sy,sz);me.position.set(x,y,z);me.castShadow=!ghost;body.add(me);if(ol!==0)addOutline(me,ol||.04,olc);return me;};
  sph(.36,1,.92,1.02,0,.34,0,m);
  // the ghost wears the very same scarf, faded out
  const scarfM=ghost?mat({color:0xffd9a8,transparent:true,opacity:.5}):mat({color:0xffa23c});
  {const sc=new THREE.Mesh(new THREE.TorusGeometry(.27,.075,8,22),scarfM);sc.rotation.x=Math.PI/2+.12;sc.position.set(0,.54,.06);sc.castShadow=!ghost;body.add(sc);addOutline(sc,.02,ghost?GHOST_OL:0x7a3a2a);const kn=new THREE.Mesh(new THREE.SphereGeometry(.09,10,8),sc.material);kn.position.set(.18,.46,.24);body.add(kn);}
  sph(.12,1,.55,1.5,-.16,.05,.2,m,.03);sph(.12,1,.55,1.5,.16,.05,.2,m,.03);
  sph(.1,1,1,1,0,.3,-.38,ghost?m:mat({color:0x3a3544}),.03);
  const earL=sph(.2,.42,1.8,.32,-.15,.88,-.02,m);earL.rotation.z=.14;
  const earR=sph(.2,.42,1.75,.32,.15,.86,-.02,m);earR.rotation.z=-.14;
  const inL=sph(.2,.2,1.35,.2,-.15,.86,.045,pink,0);inL.rotation.z=.14;
  const inR=sph(.2,.2,1.3,.2,.15,.84,.045,pink,0);inR.rotation.z=-.14;
  // the same face on both: the ghost keeps its eyes open, the sleeper has lids that close
  const eyesOpen=[],eyesShut=[];
  const sclera=ghost?mat({color:0xf2fbff,transparent:true,opacity:.75}):mat({color:0xfffdf4});
  const pupilM=ghost?mat({color:0x2b5572,transparent:true,opacity:.8}):mat({color:0x17131c});
  const lidM=ghost?mat({color:0xcfeaff,transparent:true,opacity:.85}):mat({color:0xfffdf4});
  for(const sx of[-1,1]){
    eyesOpen.push(sph(.07,1,1.25,.6,sx*.12,.44,.32,sclera,0),sph(.038,1,1.2,.6,sx*.12-sx*.005,.435,.35,pupilM,0));
    const lid=sph(.082,1,.2,.62,sx*.12,.442,.328,lidM,0);lid.visible=false;eyesShut.push(lid);
  }
  sph(.028,1,.8,.8,0,.35,.355,ghost?mat({color:0xd9eeff,transparent:true,opacity:.6}):mat({color:0xe59aaa}),0);
  if(ghost){
    // instead of standing on the grass, the ghost trails off into a wisp
    [[.2,-.02,.3],[.13,-.15,.16]].forEach(([r,y,o])=>{
      const w=new THREE.Mesh(new THREE.SphereGeometry(r,16,12),new THREE.MeshBasicMaterial({color:0xdff2ff,transparent:true,opacity:o,depthWrite:false}));
      w.position.set(0,y,0);w.scale.set(1,.8,1);body.add(w);
    });
  }
  floatG.scale.setScalar(1.35);
  rab.userData={floatG,breath,body,ears:[earL,earR,inL,inR],
    earBase:[earL,earR,inL,inR].map(e=>e.rotation.z),eyesOpen,eyesShut,fur:m,scarf:scarfM};
  return rab;
}
const W0=[5,3],B0=[1,2];
const GHOST_HOVER=.26;   // how far off the ground the ghost drifts
const ghost=makeRabbit('ghost'),rabbit=makeRabbit('rabbit');
ghost.position.set(W0[0]+.5,0,W0[1]+.5);rabbit.position.set(B0[0]+.5,0,B0[1]+.5);
ghost.rotation.y=-Math.PI/2;rabbit.rotation.y=Math.PI/4;
ghost.scale.set(1.1/K,1.1,1.1/K);rabbit.scale.set(1.1/K,1.1,1.1/K);
world.add(ghost,rabbit);
// the cold light the ghost carries
const glowTex=(()=>{const c=document.createElement('canvas');c.width=c.height=128;const g=c.getContext('2d'),gr=g.createRadialGradient(64,64,4,64,64,64);gr.addColorStop(0,'rgba(255,255,255,.95)');gr.addColorStop(.4,'rgba(255,252,235,.4)');gr.addColorStop(1,'rgba(255,252,235,0)');g.fillStyle=gr;g.fillRect(0,0,128,128);const t=new THREE.CanvasTexture(c);t.encoding=THREE.sRGBEncoding;return t;})();
const glow=new THREE.Sprite(new THREE.SpriteMaterial({map:glowTex,color:0xbfe6ff,transparent:true,opacity:.2,depthWrite:false,blending:THREE.AdditiveBlending}));
glow.scale.setScalar(2.3);glow.position.y=.6;ghost.userData.floatG.add(glow);
ghost.userData.floatG.position.y=GHOST_HOVER;   // a ghost does not touch the ground
// dashed ring under the sleeping rabbit
const ringTex=(()=>{const c=document.createElement('canvas');c.width=c.height=256;const g=c.getContext('2d');g.strokeStyle='#fffdf4';g.lineWidth=12;g.lineCap='round';g.setLineDash([36,26]);g.beginPath();g.arc(128,128,108,0,TAU);g.stroke();const t=new THREE.CanvasTexture(c);t.encoding=THREE.sRGBEncoding;return t;})();
const ring=new THREE.Mesh(new THREE.PlaneGeometry(1.5,1.5),new THREE.MeshBasicMaterial({map:ringTex,transparent:true,depthWrite:false,opacity:.9}));
ring.rotation.x=-Math.PI/2;ring.position.y=.03;ring.scale.setScalar(1.2);rabbit.add(ring);
// the orb the ghost becomes as it slips into the body
const orb=new THREE.Sprite(new THREE.SpriteMaterial({map:glowTex,transparent:true,opacity:0,depthWrite:false,blending:THREE.AdditiveBlending}));
orb.scale.setScalar(1.3);world.add(orb);
const orbP={p:0,on:0};
// footprints that record the ghost's route
const markTex=(()=>{const c=document.createElement('canvas');c.width=c.height=128;const g=c.getContext('2d');g.fillStyle='rgba(255,255,245,.35)';g.beginPath();g.arc(64,64,46,0,TAU);g.fill();g.strokeStyle='rgba(255,255,245,.95)';g.lineWidth=8;g.stroke();const t=new THREE.CanvasTexture(c);t.encoding=THREE.sRGBEncoding;return t;})();
const markers=[];
for(let i=0;i<52;i++){const m=new THREE.Mesh(new THREE.PlaneGeometry(.62,.62),new THREE.MeshBasicMaterial({map:markTex,transparent:true,depthWrite:false}));m.rotation.x=-Math.PI/2;m.position.y=.045;m.scale.setScalar(0);world.add(m);markers.push(m);}

/* ---------- the rabbit sleeps until its ghost comes home ---------- */
const zTex=(()=>{
  const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d');
  g.font='bold 52px Gaegu, "Comic Sans MS", cursive';g.textAlign='center';g.textBaseline='middle';
  g.lineWidth=8;g.lineJoin='round';g.strokeStyle='rgba(26,54,92,.7)';g.strokeText('z',32,34);
  g.fillStyle='#fffdf4';g.fillText('z',32,34);
  const t=new THREE.CanvasTexture(c);t.encoding=THREE.sRGBEncoding;return t;
})();
// the rabbit is scaled unevenly, so the z's hang in a group that undoes that
const zzzG=new THREE.Group();zzzG.scale.set(K,1,K);rabbit.add(zzzG);
const zzz=[];
for(let i=0;i<3;i++){
  const s=new THREE.Sprite(new THREE.SpriteMaterial({map:zTex,transparent:true,depthWrite:false,opacity:0}));
  s.scale.setScalar(.4);s.position.set(.4,1.8,0);zzzG.add(s);zzz.push(s);
}
let zzzT=null,asleep=true;
function zzzLoop(){
  if(zzzT)zzzT.kill();
  if(reduce){zzz.forEach((s,i)=>{s.material.opacity=.9;s.position.set(.4+i*.22,1.8+i*.34,0);s.scale.setScalar(.36+i*.1);});return;}
  zzzT=gsap.timeline({repeat:-1});
  zzz.forEach((s,i)=>{
    const t0=i*.85;
    zzzT.fromTo(s.position,{x:.34,y:1.7},{x:.78+i*.07,y:2.74,duration:2.5,ease:'sine.out'},t0);
    zzzT.fromTo(s.scale,{x:.26,y:.26},{x:.6,y:.6,duration:2.5,ease:'sine.out'},t0);
    zzzT.fromTo(s.material,{opacity:0},{opacity:.95,duration:.55},t0);
    zzzT.to(s.material,{opacity:0,duration:1.1},t0+1.4);
  });
  zzzT.to({},{duration:.3},4.1);
}
/* asleep: lids down, ears folded back, head dipped, slow deep breathing.
   awake: ears spring up, a sleepy blink, and the ordinary idle life resumes. */
function setSleep(on,animate){
  asleep=on;
  const ud=rabbit.userData;
  gsap.killTweensOf([ud.breath.scale,ud.breath.rotation,ud.floatG.position,...ud.ears.map(e=>e.rotation),...zzz.map(z=>z.material)]);
  ud.eyesOpen.forEach(o=>o.visible=!on);
  ud.eyesShut.forEach(o=>o.visible=on);
  const d=animate?.45:0;
  if(on){
    ud.ears.forEach((e,i)=>gsap.to(e.rotation,{z:ud.earBase[i]*7,x:-.3+(i%2?.1:-.1),duration:d,ease:'power2.out',
      onComplete(){if(!reduce)gsap.to(e.rotation,{x:'-=.06',duration:2.6+i*.4,yoyo:true,repeat:-1,ease:'sine.inOut'});}}));
    gsap.to(ud.breath.rotation,{x:-.09,duration:d,ease:'power2.out'});
    gsap.to(ud.floatG.position,{y:-.05,duration:d,ease:'power2.out'});
    if(!reduce)gsap.to(ud.breath.scale,{y:1.075,x:.963,z:.963,duration:2.3,yoyo:true,repeat:-1,ease:'sine.inOut'});
    zzzLoop();
  }else{
    if(zzzT){zzzT.kill();zzzT=null;}
    zzz.forEach(s=>gsap.to(s.material,{opacity:0,duration:.3}));
    ud.ears.forEach((e,i)=>gsap.to(e.rotation,{z:ud.earBase[i],x:0,duration:.7,ease:'elastic.out(1,.45)',
      onComplete(){if(!reduce)gsap.to(e.rotation,{z:ud.earBase[i]+(i%2?-.07:.07),duration:1.9+i*.3,yoyo:true,repeat:-1,ease:'sine.inOut'});}}));
    gsap.to(ud.breath.rotation,{x:0,duration:.5,ease:'back.out(2)'});
    gsap.to(ud.floatG.position,{y:0,duration:.5,ease:'back.out(2)'});
    if(!reduce)gsap.to(ud.breath.scale,{y:1.035,x:.985,z:.985,duration:1.5,yoyo:true,repeat:-1,ease:'sine.inOut'});
    if(animate){   // one last sleepy blink
      gsap.delayedCall(.22,()=>{if(asleep)return;ud.eyesOpen.forEach(o=>o.visible=false);ud.eyesShut.forEach(o=>o.visible=true);});
      gsap.delayedCall(.36,()=>{if(asleep)return;ud.eyesOpen.forEach(o=>o.visible=true);ud.eyesShut.forEach(o=>o.visible=false);});
    }
  }
}

/* ---------- clouds, distant islands, birds, motes ---------- */
function makeCloud(seed,s){
  const r=rng(seed),g=new THREE.Group(),n=5+Math.floor(r()*3);
  const add=(rad,x,y,z)=>{const m=new THREE.Mesh(new THREE.SphereGeometry(rad,18,12),cloudMat);m.scale.set(1,.8,1);m.position.set(x,y,z);g.add(m);addOutline(m,.05,0x6b97b8);};
  for(let i=0;i<n;i++)add(.85+r()*.5,(i-(n-1)/2)*1.05,(r()-.5)*.2,(r()-.5)*.8);
  for(let i=0;i<n-2;i++)add(.7+r()*.45,(i-(n-3)/2)*1.1+(r()-.5)*.3,.7+r()*.35,(r()-.5)*.6);
  g.scale.setScalar(s);return g;
}
const clouds=[];
[[-8.5,3.4,-14,1.0,.3],[8.6,4.4,-18,1.15,.26],[10.6,-1.8,-12,1.0,.28],[-10.2,-2.4,-10,1.0,.24],[-4.5,-7.8,6,1.1,.2],[-27,1.5,-16,1.1,.27],[26,-3,-14,1,.25],[-18,-6,-8,1,.22],[19,6,-20,1.2,.25],[-31,6,-22,1.1,.28],[31,1,-18,1,.26],[-14,8,-24,1.1,.24],[14,-6.5,-10,1,.23]].forEach(([sx,sy,d,s,v],i)=>{
  const c=makeCloud(100+i,s);c.position.copy(atScreen(sx,sy,d));c.userData.v=v;scene.add(c);clouds.push(c);
});
(function distant(){
  const hz=mat({color:0xb7d3e6}),top=mat({color:0xb9dcc4}),leaf=mat({color:0xa6cdb4});
  [[-9.5,3.1,-30,.9],[8.5,4.8,-34,.7],[-3,5.4,-38,.55]].forEach(([sx,sy,d,s])=>{
    const g=new THREE.Group();
    const rock=new THREE.Mesh(new THREE.CylinderGeometry(1.3,.25,1.8,7),new THREE.MeshBasicMaterial({color:0xaac6dc}));rock.position.y=-.9;g.add(rock);
    const cap=new THREE.Mesh(new THREE.CylinderGeometry(1.35,1.3,.18,7),new THREE.MeshBasicMaterial({color:0xb9dcc4}));g.add(cap);
    const tr=new THREE.Mesh(new THREE.SphereGeometry(.38,10,8),new THREE.MeshBasicMaterial({color:0xa2cdb3}));tr.position.set(.2,.5,0);g.add(tr);
    g.scale.setScalar(s);g.position.copy(atScreen(sx,sy,d));scene.add(g);
  });
})();
const birds=[];
for(let i=0;i<2;i++){
  const g=new THREE.Group(),wm=new THREE.MeshBasicMaterial({color:0xffffff,side:THREE.DoubleSide});
  const mk=sx=>{const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0, sx*.5,.05,.12, sx*.2,0,-.22],3));geo.computeVertexNormals();const w=new THREE.Mesh(geo,wm);g.add(w);return w;};
  g.userData={l:mk(-1),r:mk(1),a:i*1.6+.4,rad:11+i*1.1,h:6.5+i*.5,sp:.12+i*.02};scene.add(g);birds.push(g);
}
const moteTex=glowTex;
const motes=[];
for(let i=0;i<16;i++){const s=new THREE.Sprite(new THREE.SpriteMaterial({map:moteTex,transparent:true,opacity:.7,depthWrite:false,blending:THREE.AdditiveBlending}));s.scale.setScalar(.12+Math.random()*.1);s.position.set(Math.random()*12-1,Math.random()*5,Math.random()*10-1);s.userData={ph:Math.random()*6.28,v:.1+Math.random()*.2};scene.add(s);motes.push(s);}

/* ---------- resize ---------- */
function resize(){
  const w=window.innerWidth,h=window.innerHeight,a=w/h;
  renderer.setSize(w,h,false);
  // The view must be at least this many world units across or the island is
  // clipped. On a tall phone that minimum is what decides the vertical span
  // too, so a desktop-sized margin there would shrink the island to a speck —
  // portrait therefore keeps only as much sky as it needs.
  const needW=a<0.85?12.4:15.5*1.12;
  let vh=11.6*1.12;if(a*vh<needW)vh=needW/a;vh*=VS*EZ;
  cam.left=-vh*a/2;cam.right=vh*a/2;cam.top=vh/2;cam.bottom=-vh/2;cam.updateProjectionMatrix();
}
window.addEventListener('resize',resize);resize();

/* ---------- the game ---------- */
const capEl=document.getElementById('cap'),sayEl=document.getElementById('say'),dotEl=document.getElementById('dot');
function say(text,kind){
  gsap.to(capEl,{opacity:0,duration:.15,onComplete(){sayEl.textContent=text;dotEl.className=kind||'w';dotEl.style.display=kind==='none'?'none':'';gsap.to(capEl,{opacity:1,duration:.25});}});
}
const DIRS={E:[1,0],W:[-1,0],N:[0,-1],S:[0,1]},OPP={N:'S',S:'N',E:'W',W:'E'};

/* ---------- the great courtyard: a big extra lawn, only used by the biggest level ---------- */
const boulderMat=rockMat;   // follows the "Floating rock" colour you picked
/* reflective water: the scene is drawn again, mirrored, and the pond shows it with ripples, a fresnel mix and sun glints */
const WATER_Y=-.27;
const reflRT=new THREE.WebGLRenderTarget(512,512,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});
reflRT.texture.encoding=THREE.sRGBEncoding;
const reflCam=new THREE.OrthographicCamera(-10,10,10,-10,-100,200);
const reflClip=new THREE.Plane(new THREE.Vector3(0,1,0),-WATER_Y);
const waterMeshes=[];
const waterMat=new THREE.ShaderMaterial({
  uniforms:{refl:{value:reflRT.texture},reflM:{value:new THREE.Matrix4()},time:{value:0},tint:{value:new THREE.Color(0x62cdf0)},ice:{value:0},
    skyTop:{value:new THREE.Color(0x2bbaf7)},skyLow:{value:new THREE.Color(0x9ddcf6)},sunDir:{value:new THREE.Vector3(3,15,10).normalize()},camDir:{value:new THREE.Vector3(1,1,1).normalize()}},
  vertexShader:'varying vec3 vW;void main(){vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}',
  fragmentShader:`
  uniform sampler2D refl;uniform mat4 reflM;uniform float time;uniform vec3 tint,skyTop,skyLow,sunDir,camDir;uniform float ice;varying vec3 vW;
  void main(){
    vec2 p=vW.xz;
    float a1=p.x*3.1+time*1.1,a2=p.y*2.7-time*.9,a3=(p.x+p.y)*5.3+time*1.7,a4=(p.x-p.y)*7.9-time*2.1;
    float h=sin(a1)*.5+sin(a2)*.5+sin(a3)*.35+sin(a4)*.25;
    float dx=1.55*cos(a1)+1.85*cos(a3)+1.97*cos(a4);
    float dz=1.35*cos(a2)+1.85*cos(a3)-1.97*cos(a4);
    vec3 n=normalize(mix(vec3(-dx*.03,1.,-dz*.03),vec3(0.,1.,0.),ice*.92));
    vec4 rc=reflM*vec4(vW,1.);
    vec2 uv=rc.xy/rc.w*.5+.5+n.xz*.022;
    vec4 r=texture2D(refl,uv);
    vec3 sky=mix(skyLow,skyTop,clamp(uv.y*1.3-.1,0.,1.));
    vec3 rcol=mix(sky,r.rgb,r.a);
    rcol=mix(rcol,mix(skyLow,vec3(1.),.35),.42);   // lift the dark parts so the pond stays light
    float nv=clamp(dot(n,camDir),0.,1.);
    float fres=mix(.3,.5,ice)+.6*pow(1.-nv,4.);
    vec3 body=mix(tint*.9,tint*1.15,.5+.28*h);
    float caus=pow(abs(sin(p.x*9.+h*2.)*sin(p.y*9.-h*2.)),6.)*.07*(1.-ice);
    float ca=abs(sin(p.x*4.1+sin(p.y*3.3)*1.6)),cb=abs(sin(p.y*3.7+sin(p.x*2.9)*1.4));
    caus+=(1.-smoothstep(0.,.07,min(ca,cb)))*.22*ice;
    vec3 col=mix(body,rcol,fres)+caus;
    vec3 R=reflect(-camDir,n);
    float sp=max(dot(R,sunDir),0.);
    col+=vec3(1.,.97,.85)*(pow(sp,160.)*1.1+pow(sp,24.)*.1);
    gl_FragColor=vec4(col,1.);
  }`});
waterMat.color=waterMat.uniforms.tint.value;
const BASE_BLOCKED=['3,2','5,2'];
/* every level can bring its own walkway under the old island.
   rows start at z=4, columns at x=0.   1 grass   2 raised step   3 tall ledge   o boulder   t tree   ~ pond   . nothing */
const HGT={'1':0,'2':.5,'3':1,'o':0,'t':0,'m':0,'b':0,'p':0,'l':0};
let levelG=null,levelVines=[],extraKeys=[];
function parseRows(L){
  const tiles=[],water=[];
  (L.rows||[]).forEach((row,i)=>{const z=4+i;[...row].forEach((c,x)=>{
    if(c in HGT)tiles.push({x,z,h:HGT[c],c});else if(c==='~')water.push({x,z});});});
  return {tiles,water};
}
function miniTree(x,y,z,sc,seed){
  const g=new THREE.Group();g.position.set(x,y,z);g.scale.set(sc/K,sc,sc/K);
  const tr=new THREE.Mesh(new THREE.CylinderGeometry(.09,.14,.7,7),mat({color:0xa5714f}));tr.position.y=.35;tr.castShadow=true;g.add(tr);addOutline(tr,.025,0x6a4a38);
  const r=rng(seed);
  [[0,.95,0,.5],[.2,1.2,.1,.36],[-.16,1.15,-.12,.32]].forEach(([px,py,pz,rad],i)=>{
    const c=new THREE.Mesh(new THREE.SphereGeometry(rad,12,9),leafMats[i%3]);c.position.set(px,py,pz);c.castShadow=true;g.add(c);addOutline(c,.03,0x1f6f5e);});
  return g;
}
function disposeLevelProps(){
  waterMeshes.length=0;
  if(levelG){world.remove(levelG);levelG.traverse(o=>{if(o.geometry)o.geometry.dispose();});levelG=null;}
  levelVines.forEach(v=>{gsap.killTweensOf(v.rotation);const i=vines.indexOf(v);if(i>=0)vines.splice(i,1);});levelVines=[];
}
function buildLevelProps(L){
  disposeLevelProps();extraKeys.forEach(k=>delete topOf[k]);extraKeys=[];
  BLOCKED.clear();BASE_BLOCKED.forEach(k=>BLOCKED.add(k));
  if(!L.rows)return;
  const {tiles,water}=parseRows(L);
  levelG=new THREE.Group();world.add(levelG);
  const r=rng(91),at=new Map();
  tiles.forEach(t=>{const k=t.x+','+t.z;at.set(k,t);topOf[k]=t.h;extraKeys.push(k);if('otmbpl'.includes(t.c))BLOCKED.add(k);});
  // terrain: one body per run of equal height
  let ri=0;
  const rowsArr=L.rows;
  rowsArr.forEach((row,i)=>{const z=4+i;
    let x=0;
    while(x<row.length){
      const c=row[x];
      if(!(c in HGT)&&c!=='~'){x++;continue;}
      const h=c==='~'?-.28:HGT[c];let x1=x;
      while(x1<row.length&&((row[x1]==='~')===(c==='~'))&&(c==='~'||(row[x1] in HGT&&HGT[row[x1]]===h)))x1++;
      const w=x1-x,cx=(x+x1)/2,cz=z+.5,bh=h+1.9;
      const body=new THREE.Mesh(bevelBox(w-.04,bh,.96,.12),dirtMat);body.position.set(cx,h-.2-bh/2,cz);body.castShadow=body.receiveShadow=true;levelG.add(body);addOutline(body,.03,0xb07a50);
      const cap=new THREE.Mesh(bevelBox(w+.05,.34,1.05,.15),c==='~'?waterMat:(L.theme==='city'&&h>0?walkMat:grassMat));cap.position.set(cx,h-.17+.004,cz);cap.castShadow=cap.receiveShadow=c!=='~';levelG.add(cap);if(c==='~')waterMeshes.push(cap);addOutline(cap,.03,c==='~'?0x3a9cc0:0x4f9a2a);
      if(h>=0){underRock(x,x1,z,z+1,-2,2.2+r()*1.2,70+ri++);levelG.add(world.children[world.children.length-1]);}
      x=x1;
    }
  });
  levelFringe=L.theme==='city'?null:grassFringe(tiles,levelG,92);
  // vines hang below tiles that have nothing south of them
  tiles.filter(t=>t.h===0&&L.theme!=='city'&&!at.has(t.x+','+(t.z+1))&&r()<.5).forEach(t=>{
    const g=new THREE.Group();g.position.set(t.x+.2+r()*.6,-2,t.z+1.02);g.scale.set(1/K,1,1/K);
    const len=1+r()*1.2;
    const st=new THREE.Mesh(new THREE.CylinderGeometry(.03,.04,len,5),mat({color:0x2f7a35}));st.position.y=-len/2;g.add(st);
    for(let k=0;k<4;k++){const l=new THREE.Mesh(new THREE.SphereGeometry(.11,8,6),mat({color:k%2?0x5fb04a:0x3f9a42}));l.scale.set(1.6,.5,1);l.position.set(k%2?.1:-.1,-len*(.15+k*.2),0);l.rotation.z=k%2?.5:-.5;g.add(l);}
    levelG.add(g);vines.push(g);levelVines.push(g);
    gsap.to(g.rotation,{z:.12,x:.08,duration:2.4+r(),yoyo:true,repeat:-1,ease:'sine.inOut'});
  });
  // boulders, trees, lily pads
  tiles.forEach((t,i)=>{
    if(t.c==='o'&&L.theme==='city'){
      const alongX=at.has((t.x-1)+','+t.z)||at.has((t.x+1)+','+t.z);
      levelG.add(parkedCar(t.x+.5,t.h,t.z+.5,1.12,alongX,['#ff9aa8','#8ec5ff','#ffd966','#b8e0a0','#d4b0ff'][i%5]));
    }else if(t.c==='o'){
      const g=new THREE.Group();g.position.set(t.x+.5,t.h,t.z+.5);g.rotation.y=r()*6;
      const sc=1.15+r()*.18,hh=.62+r()*.2;g.scale.set(sc/K,hh,sc/K);
      const geo=new THREE.SphereGeometry(.5,10,8),p=geo.attributes.position;
      for(let v=0;v<p.count;v++){const k=1+(Math.sin(v*12.9+i)*.5+Math.sin(v*4.1+i*2)*.5)*.09;p.setXYZ(v,p.getX(v)*k,p.getY(v)*(p.getY(v)<0?.55:1),p.getZ(v)*k);}
      geo.computeVertexNormals();
      const m=new THREE.Mesh(geo,boulderMat);m.position.y=.38;m.castShadow=m.receiveShadow=true;g.add(m);addOutline(m,.03,0x8a6a5a);
      const cap=new THREE.Mesh(new THREE.SphereGeometry(.5,12,8),mossMat);cap.scale.set(.82,.3,.78);cap.position.set((r()-.5)*.1,.66,(r()-.5)*.1);cap.castShadow=true;g.add(cap);addOutline(cap,.022,MOSS_OL);
      levelG.add(g);
    }else if(L.theme==='city'&&(t.c==='b'||t.c==='p'||t.c==='l')){
      /* handled in the city block below */
    }else if(t.c==='t'||t.c==='m'){
      const cx=t.x+.5,cz=t.z+.5,th=L.theme;
      if(th==='snow')levelG.add(t.c==='m'?snowman(cx,t.h,cz,1.05,r()*6):pineTree(cx,t.h,cz,1.05+r()*.2));
      else if(th==='city'){
        const alongX=at.has((t.x-1)+','+t.z)||at.has((t.x+1)+','+t.z);
        levelG.add(t.c==='m'?parkedCar(cx,t.h,cz,1.12,alongX,['#ffb3c6','#9ad1ff','#ffd966','#b8e0a0'][i%4]):streetLamp(cx,t.h,cz,1));
      }else levelG.add(miniTree(cx,t.h,cz,.95+r()*.2,i+5));
    }
  });
  water.forEach((w,i)=>{
    if((!L.theme||L.theme==='meadow')&&r()<.55){const pad=new THREE.Mesh(new THREE.CylinderGeometry(.24,.24,.03,12),mat({color:0x5fb04a}));pad.scale.set(1/K,1,1/K);pad.position.set(w.x+.3+r()*.4,WATER_Y+.03,w.z+.3+r()*.4);levelG.add(pad);
      if(r()<.5){const f=new THREE.Mesh(new THREE.SphereGeometry(.09,8,6),mat({color:0xffb0c8}));f.scale.set(1/K,1,1/K);f.position.set(pad.position.x,WATER_Y+.07,pad.position.z);levelG.add(f);}}
  });
  if(L.theme==='city'){   // enclosed gaps become dark storm-drain pits
    L.rows.forEach((row,i)=>[...row].forEach((c,x)=>{
      if(c!=='.')return;const z=4+i;
      const n=[[1,0],[-1,0],[0,1],[0,-1]].filter(([dx,dz])=>at.has((x+dx)+','+(z+dz))).length;
      if(n<3)return;
      const pit=new THREE.Mesh(new THREE.BoxGeometry(.9,.04,.9),mat({color:0x2a2c38}));pit.position.set(x+.5,-.75,z+.5);levelG.add(pit);
    }));
  }
  if(L.theme==='city'){   // buildings, shops, poles, traffic lights, street furniture and overhead wires
    const anchors=[],pal=['#ffd6c9','#cfe6ff','#e4d4ff','#fff1b8','#d4f0d0','#ffc9dc'];
    let bi=0;
    tiles.forEach((t,i)=>{
      const cx=t.x+.5,cz=t.z+.5;
      if(t.c==='b'){
        const shop=at.has(t.x+','+(t.z+1))||at.has((t.x+1)+','+t.z)?bi%3!==2:false,h=shop?1.05+(bi%2)*.25:1.6+(bi%3)*.3;
        levelG.add(building(cx,t.h,cz,h,pal[bi%pal.length],shop,40+bi));anchors.push(new THREE.Vector3(cx,t.h+h+.12,cz));bi++;
      }else if(t.c==='p'){levelG.add(electricPole(cx,t.h,cz,1));anchors.push(new THREE.Vector3(cx,t.h+2.38*1,cz));}
      else if(t.c==='l'){levelG.add(trafficLight(cx,t.h,cz,1,(i%2)*Math.PI/2));}
      else if(t.c==='t'){anchors.push(new THREE.Vector3(cx+.2,t.h+1.46,cz));}
    });
    // overhead wires: every pole reaches for its two nearest neighbours
    const poles=anchors.filter(a=>a.y>2.2),seen=new Set();
    poles.forEach((a,ai)=>{
      anchors.filter(b=>b!==a).map(b=>[b,a.distanceTo(b)]).filter(([,d])=>d<4.6).sort((u,v)=>u[1]-v[1]).slice(0,2).forEach(([b,d])=>{
        const key=[a.x,a.z,b.x,b.z].sort().join();if(seen.has(key))return;seen.add(key);
        levelG.add(wireBetween(a,b,.22+d*.04));
        const a2=a.clone(),b2=b.clone();a2.y-=.25;b2.y-=.12;levelG.add(wireBetween(a2,b2,.2+d*.04));
      });
    });
    // little street furniture on tile corners
    const roads=tiles.filter(t=>t.h===0&&'1'.includes(t.c)&&!L.stones.some(s=>s[0]===t.x&&s[1]===t.z)&&!L.levers.some(s=>s[0]===t.x&&s[1]===t.z));
    const fr=rng(77);
    [['h',3],['m',2],['b',3]].forEach(([kind,n])=>{
      for(let k=0;k<n&&roads.length;k++){
        const t=roads.splice(Math.floor(fr()*roads.length),1)[0],g=propGroup(t.x+.16,t.h,t.z+.16,1);
        if(kind==='h'){const b=new THREE.Mesh(new THREE.CylinderGeometry(.07,.09,.26,8),hydrantMat);b.position.y=.13;g.add(b);const c=new THREE.Mesh(new THREE.SphereGeometry(.08,8,6),hydrantMat);c.position.y=.28;g.add(c);const n2=new THREE.Mesh(new THREE.CylinderGeometry(.03,.03,.22,6),hydrantMat);n2.rotation.z=Math.PI/2;n2.position.y=.18;g.add(n2);}
        else if(kind==='m'){const b=new THREE.Mesh(bevelBox(.2,.26,.16,.04),boxBlue);b.position.y=.4;g.add(b);const l=new THREE.Mesh(new THREE.CylinderGeometry(.025,.025,.3,6),postMat);l.position.y=.15;g.add(l);}
        else{const b=new THREE.Mesh(new THREE.CylinderGeometry(.1,.08,.26,9),binMat);b.position.y=.13;g.add(b);const l=new THREE.Mesh(new THREE.CylinderGeometry(.11,.11,.03,9),postMat);l.position.y=.27;g.add(l);}
        levelG.add(g);
      }
    });
  }
  if(L.theme==='city'){   // enclosed gaps become dark storm-drain pits

    tiles.forEach(t=>{
      if(t.h!==0||t.c==='o'||t.c==='t'||t.c==='m')return;
      const hx=at.has((t.x-1)+','+t.z)||at.has((t.x+1)+','+t.z),hz=at.has(t.x+','+(t.z-1))||at.has(t.x+','+(t.z+1));
      const mk=(lw,ld)=>{const d=new THREE.Mesh(new THREE.BoxGeometry(lw,.012,ld),dashMat);d.position.set(t.x+.5,t.h+.012,t.z+.5);d.receiveShadow=true;levelG.add(d);};
      if(hx&&!hz)mk(.34,.06);else if(hz&&!hx)mk(.06,.34);else if(hx&&hz){mk(.2,.06);mk(.06,.2);}
    });
  }
  // flowers and tufts on the free grass
  const meadow=!L.theme||L.theme==='meadow'||L.theme==='blossom';
  const free=!meadow?[]:tiles.filter(t=>t.c!=='o'&&t.c!=='t'&&t.c!=='m'&&!L.stones.some(s=>s[0]===t.x&&s[1]===t.z)&&!L.levers.some(s=>s[0]===t.x&&s[1]===t.z));
  const fl=[],tf=[];
  free.forEach(t=>{
    if(r()<.5){const n=1+Math.floor(r()*2);for(let i=0;i<n;i++)fl.push({x:t.x+.12+r()*.76,z:t.z+.12+r()*.76,y:t.h,c:['#fffdf5','#ffd84d','#9db8ff','#ffb0c8'][Math.floor(r()*4)]});}
    if(r()<.6)for(let j=0;j<3;j++)tf.push({x:t.x+.1+r()*.8,z:t.z+.1+r()*.8,y:t.h,rx:(r()-.5)*.6,rz:(r()-.5)*.6});
  });
  const col=new THREE.Color();
  const geoF=new THREE.SphereGeometry(.075,8,6);geoF.scale(1/K,1,1/K);
  const fm=new THREE.InstancedMesh(geoF,new THREE.MeshToonMaterial({gradientMap:gm}),Math.max(1,fl.length));fm.count=fl.length;
  fl.forEach((f,i)=>{dummy.position.set(f.x,f.y+.2,f.z);dummy.rotation.set(0,0,0);dummy.scale.set(1.3,1,1.3);dummy.updateMatrix();fm.setMatrixAt(i,dummy.matrix);col.set(f.c);fm.setColorAt(i,col);});
  levelG.add(fm);
  const geoT=new THREE.SphereGeometry(.075,8,6);geoT.scale(1/K,.75,1/K);
  const tm=new THREE.InstancedMesh(geoT,new THREE.MeshToonMaterial({gradientMap:gm}),Math.max(1,tf.length));tm.count=tf.length;
  tf.forEach((f,i)=>{dummy.position.set(f.x,f.y+.19,f.z);dummy.rotation.set(f.rx,0,f.rz);dummy.scale.set(1,.8+((i*37)%10)/14,1);dummy.updateMatrix();tm.setMatrixAt(i,dummy.matrix);col.set(['#b9e07a','#a2d56c','#cbea8e'][i%3]);tm.setColorAt(i,col);});
  levelG.add(tm);
  free.filter(()=>r()<.07).forEach(t=>{
    const g=new THREE.Group();g.position.set(t.x+.2+r()*.6,t.h,t.z+.2+r()*.6);g.scale.set(.8/K,.8,.8/K);
    const stem=new THREE.Mesh(new THREE.CylinderGeometry(.05,.07,.2,8),mat({color:0xfff3e0}));stem.position.y=.1;g.add(stem);
    const cap=new THREE.Mesh(new THREE.SphereGeometry(.17,12,8,0,Math.PI*2,0,Math.PI/2),mushMat);cap.position.y=.2;cap.castShadow=true;g.add(cap);addOutline(cap,.02,0x7a2a3a);
    levelG.add(g);});
}
/* ---------- themes: meadow, snow, city ---------- */
const THEMES={
  meadow:{},
  snow:{tex:snowPix,ice:1,flakes:true,cool:true,colors:{"Grass": "#dedede", "Earth sides": "#51606c", "Floating rock": "#2e3238", "Pond water": "#c4ecff", "Moss": "#ffffff", "Arch stone": "#ededed", "Pushable stone": "#d1e7ff", "Pedestal": "#2e3238", "Bamboo gate": "#1daa0e", "Teal trees": "#9accd5", "Blossom light": "#ffffff", "Blossom dark": "#f976b1", "Mushroom caps": "#b51717", "Lever knob": "#e6ab98", "Lever and wood": "#5c2900", "Lantern glass": "#ffb624", "Lantern roof": "#e4572e", "Ghost": "#7cc2ea", "Ghost scarf": "#ffcf9a", "Sleeping rabbit": "#0a0a0b", "Rabbit scarf": "#ffa23c", "Sky top": "#6fa8d8", "Sky middle": "#b5d6ee", "Sky bottom": "#eef5fb", "Clouds": "#ffffff"}},
  autumn:{flakes:true,flakeColor:'#e8742a',colors:{"Grass":"#e3a23e","Earth sides":"#a8683a","Floating rock":"#6b4a3a","Pond water":"#a9d8e0","Moss":"#b8651d","Teal trees":"#ea7a2c","Blossom light":"#ffb24d","Blossom dark":"#d9462a","Mushroom caps":"#b5301c","Sky top":"#ee8a52","Sky middle":"#f8b98a","Sky bottom":"#fde4bd","Clouds":"#fff1e0"}},
};
let curTheme='meadow';
function applyTheme(name){
  if(!THEMES[name])name='meadow';
  const T0=THEMES[name];
  PAL.forEach(([,items])=>items.forEach(it=>it[3](current[it[0]]||defaults[it[0]])));   // your own colours first (raw apply: never touches saved colours)
  if(T0.colors)PAL.forEach(([,items])=>items.forEach(it=>{if(T0.colors[it[0]])it[3](T0.colors[it[0]]);}));
  groundU.value=T0.tex||grassPix;waterMat.uniforms.ice.value=T0.ice||0;
  document.body.classList.toggle('cool',!!T0.cool);sun.color.set(T0.cool?0xf2f6ff:0xfff0d0);scene.children.forEach(o=>{if(o.isAmbientLight)o.color.set(T0.cool?0xeef4ff:0xfff2dd);});
  flakes.visible=!!T0.flakes;flakes.material.color.set(T0.flakeColor||'#ffffff');flakes.material.size=name==='autumn'?6.5:4.5;
  if(baseFringe)baseFringe.visible=name!=='city';
  curTheme=name;
}
/* falling snow */
const FLAKE_N=LOW?200:420,flakeGeo=new THREE.BufferGeometry(),flakePos=new Float32Array(FLAKE_N*3),flakeV=[];
{const r=rng(5);for(let i=0;i<FLAKE_N;i++){flakePos[i*3]=(r()-.5)*34;flakePos[i*3+1]=-2+r()*15;flakePos[i*3+2]=(r()-.5)*34;flakeV.push(.5+r()*.9);}
 flakeGeo.setAttribute('position',new THREE.BufferAttribute(flakePos,3));}
const flakes=new THREE.Points(flakeGeo,new THREE.PointsMaterial({color:0xffffff,size:4.5,sizeAttenuation:false,map:glowTex,transparent:true,opacity:.9,depthWrite:false}));
flakes.frustumCulled=false;flakes.visible=false;scene.add(flakes);
function tickFlakes(dt,t){
  if(!flakes.visible)return;
  flakes.position.copy(T);
  for(let i=0;i<FLAKE_N;i++){flakePos[i*3+1]-=flakeV[i]*dt*(reduce?0:1);flakePos[i*3]+=Math.sin(t*.7+i)*.25*dt*(reduce?0:1);if(flakePos[i*3+1]<-2){flakePos[i*3+1]=13;}}
  flakeGeo.attributes.position.needsUpdate=true;
}

/* ---------- little props for the snow and city themes ---------- */
const snowMat=mat({color:0xffffff}),pineMat=mat({color:0x3f9a7c}),trunkMat=mat({color:0x9a6a48}),carrotMat=mat({color:0xff8a2a}),coalMat=mat({color:0x2b2b33}),
      tyreMat=mat({color:0x2f3038}),glassMat=mat({color:0xbfe7f5}),postMat=mat({color:0x3b3f4c}),dashMat=mat({color:0xf6f2e4}),walkMat=mat({color:0xc4c7d1});
function propGroup(x,y,z,sc){const g=new THREE.Group();g.position.set(x,y,z);g.scale.set(sc/K,sc,sc/K);return g;}
function pineTree(x,y,z,sc){
  const g=propGroup(x,y,z,sc);
  const tr=new THREE.Mesh(new THREE.CylinderGeometry(.08,.11,.4,7),trunkMat);tr.position.y=.2;tr.castShadow=true;g.add(tr);addOutline(tr,.02,0x6a4a38);
  [[.46,.5,.3],[.36,.88,.42],[.26,1.22,.5]].forEach(([r,yy,hh],i)=>{
    const c=new THREE.Mesh(new THREE.ConeGeometry(r,hh,9),pineMat);c.position.y=yy;c.castShadow=true;g.add(c);addOutline(c,.03,0x1f6f5a);
    const cap=new THREE.Mesh(new THREE.ConeGeometry(r*.72,hh*.55,9),snowMat);cap.position.y=yy+hh*.26;g.add(cap);
  });
  return g;
}
function snowman(x,y,z,sc,rot){
  const g=propGroup(x,y,z,sc);g.rotation.y=rot||0;
  [[.34,.3],[.26,.78],[.19,1.14]].forEach(([r,yy])=>{const b=new THREE.Mesh(new THREE.SphereGeometry(r,14,10),snowMat);b.position.y=yy;b.castShadow=true;g.add(b);addOutline(b,.025,0x7f9bb8);});
  const nose=new THREE.Mesh(new THREE.ConeGeometry(.04,.2,6),carrotMat);nose.rotation.x=Math.PI/2;nose.position.set(0,1.14,.22);g.add(nose);
  [-.07,.07].forEach(ex=>{const e=new THREE.Mesh(new THREE.SphereGeometry(.025,6,5),coalMat);e.position.set(ex,1.2,.17);g.add(e);});
  const scarf=new THREE.Mesh(new THREE.TorusGeometry(.17,.045,8,14),mat({color:0xe4572e}));scarf.rotation.x=Math.PI/2;scarf.position.y=.96;g.add(scarf);
  const hat=new THREE.Mesh(new THREE.CylinderGeometry(.13,.15,.2,10),coalMat);hat.position.y=1.42;g.add(hat);
  const brim=new THREE.Mesh(new THREE.CylinderGeometry(.22,.22,.03,12),coalMat);brim.position.y=1.32;g.add(brim);
  return g;
}
function parkedCar(x,y,z,sc,alongX,color){
  const g=propGroup(x,y,z,sc);g.rotation.y=alongX?0:Math.PI/2;
  const bodyM=mat({color});
  const body=new THREE.Mesh(bevelBox(1.15,.3,.58,.07),bodyM);body.position.y=.26;body.castShadow=true;g.add(body);addOutline(body,.025,0x3a3f50);
  const cab=new THREE.Mesh(bevelBox(.62,.26,.5,.07),glassMat);cab.position.set(-.05,.52,0);cab.castShadow=true;g.add(cab);addOutline(cab,.02,0x3a3f50);
  [[-.38,-.29],[-.38,.29],[.38,-.29],[.38,.29]].forEach(([wx,wz])=>{const w=new THREE.Mesh(new THREE.CylinderGeometry(.11,.11,.1,12),tyreMat);w.rotation.x=Math.PI/2;w.position.set(wx,.11,wz);g.add(w);});
  [-.2,.2].forEach(hz=>{const l=new THREE.Mesh(new THREE.SphereGeometry(.05,8,6),lampMat);l.position.set(.58,.3,hz);g.add(l);});
  return g;
}
function streetLamp(x,y,z,sc){
  const g=propGroup(x,y,z,sc);
  const post=new THREE.Mesh(new THREE.CylinderGeometry(.04,.06,1.5,8),postMat);post.position.y=.75;post.castShadow=true;g.add(post);
  const base=new THREE.Mesh(new THREE.CylinderGeometry(.11,.13,.12,10),postMat);base.position.y=.06;g.add(base);
  const arm=new THREE.Mesh(new THREE.BoxGeometry(.3,.05,.05),postMat);arm.position.set(.14,1.5,0);g.add(arm);
  const head=new THREE.Mesh(new THREE.SphereGeometry(.11,10,8),lampMat);head.position.set(.3,1.46,0);g.add(head);
  const gl=new THREE.Sprite(new THREE.SpriteMaterial({map:glowTex,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,opacity:.7,color:0xffd27a}));gl.scale.setScalar(1.2);gl.position.set(.3,1.46,0);g.add(gl);
  return g;
}

const hydrantMat=mat({color:0xe5483c}),boxBlue=mat({color:0x4a78d8}),binMat=mat({color:0x5a8f78}),wireMat=new THREE.LineBasicMaterial({color:0x2a2c38}),
      redL=mat({color:0xff4a4a,emissive:0xff2222,emissiveIntensity:.8}),yelL=mat({color:0xffd24a,emissive:0xffb000,emissiveIntensity:.8}),grnL=mat({color:0x4aff8a,emissive:0x22cc55,emissiveIntensity:.8}),
      winMat=mat({color:0xffe9a8,emissive:0xffc860,emissiveIntensity:.7}),doorMat=mat({color:0x8a5a3a});
function trafficLight(x,y,z,sc,rot){
  const g=propGroup(x,y,z,sc);g.rotation.y=rot||0;
  const post=new THREE.Mesh(new THREE.CylinderGeometry(.045,.06,1.45,8),postMat);post.position.y=.72;post.castShadow=true;g.add(post);
  const head=new THREE.Mesh(bevelBox(.24,.62,.2,.05),postMat);head.position.y=1.5;head.castShadow=true;g.add(head);addOutline(head,.02,0x1f2230);
  [[redL,1.67],[yelL,1.5],[grnL,1.33]].forEach(([m,yy])=>{const l=new THREE.Mesh(new THREE.SphereGeometry(.065,8,6),m);l.position.set(0,yy,.1);g.add(l);});
  return g;
}
function electricPole(x,y,z,sc){
  const g=propGroup(x,y,z,sc);
  const post=new THREE.Mesh(new THREE.CylinderGeometry(.05,.08,2.5,7),trunkMat);post.position.y=1.25;post.castShadow=true;g.add(post);addOutline(post,.02,0x6a4a38);
  [2.3,2.05].forEach(yy=>{const bar=new THREE.Mesh(new THREE.BoxGeometry(.7,.05,.05),trunkMat);bar.position.y=yy;g.add(bar);
    [-.3,.3].forEach(bx=>{const ins=new THREE.Mesh(new THREE.CylinderGeometry(.03,.03,.09,6),glassMat);ins.position.set(bx,yy+.06,0);g.add(ins);});});
  return g;
}
function building(x,y,z,h,color,shop,seed){
  const g=new THREE.Group();g.position.set(x,y,z);g.scale.set(1.2/K,1,1.2/K);
  const r=rng(seed);
  const body=new THREE.Mesh(bevelBox(1,h,.9,.06),mat({color}));body.position.y=h/2;body.castShadow=body.receiveShadow=true;g.add(body);addOutline(body,.025,0x6a5a70);
  const roof=new THREE.Mesh(bevelBox(1.06,.1,.96,.04),walkMat);roof.position.y=h+.04;g.add(roof);
  // windows on the two faces the camera sees (+z and +x)
  const rows=Math.max(1,Math.floor((h-(shop?.55:.2))/.42));
  for(let ry=0;ry<rows;ry++)for(let c=0;c<2;c++){
    const wy=(shop?.62:.3)+ry*.42+.12;
    if(wy>h-.15)continue;
    const w1=new THREE.Mesh(new THREE.BoxGeometry(.22,.22,.02),r()<.7?winMat:glassMat);w1.position.set(-.25+c*.5,wy,.46);g.add(w1);
    const w2=new THREE.Mesh(new THREE.BoxGeometry(.02,.22,.22),r()<.7?winMat:glassMat);w2.position.set(.51,wy,-.2+c*.4);g.add(w2);
  }
  if(shop){
    const door=new THREE.Mesh(new THREE.BoxGeometry(.2,.42,.02),doorMat);door.position.set(.3,.21,.46);g.add(door);
    const shopW=new THREE.Mesh(new THREE.BoxGeometry(.4,.3,.02),winMat);shopW.position.set(-.22,.3,.46);g.add(shopW);
    const cols=[0xff6f7f,0xfff4e0];
    for(let i=0;i<6;i++){const a=new THREE.Mesh(new THREE.BoxGeometry(.17,.05,.26),mat({color:cols[i%2]}));a.position.set(-.42+i*.168,.6,.58);a.rotation.x=.45;g.add(a);}
    const sign=new THREE.Mesh(new THREE.BoxGeometry(.5,.1,.03),mat({color:0x3b3f66}));sign.position.set(0,.74,.47);g.add(sign);
  }
  return g;
}
function wireBetween(a,b,sag){
  const mid=a.clone().add(b).multiplyScalar(.5);mid.y-=sag;
  const pts=new THREE.QuadraticBezierCurve3(a,mid,b).getPoints(14);
  return new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),wireMat);
}

/* the camera looks at a different spot for each level */
function applyView(){const F=T.clone().add(PAN);cam.position.copy(F).addScaledVector(V,40);cam.lookAt(F);sun.position.copy(F).add(new THREE.Vector3(3,15,10));sun.target.position.copy(F);resize();}
function setView(L,animate){
  const v=L.view||[3.9,2.6,1],tx=v[0]*K,tz=v[1]*K;
  const sb=v[2]>1?24:15;Object.assign(sun.shadow.camera,{left:-sb,right:sb,top:sb,bottom:-sb});sun.shadow.camera.updateProjectionMatrix();
  if(!animate){T.x=tx;T.z=tz;VS=v[2];applyView();return;}
  gsap.to(T,{x:tx,z:tz,duration:1.1,ease:'power2.inOut',onUpdate:applyView});
  gsap.to(window,{duration:0});
  const o={v:VS};gsap.to(o,{v:v[2],duration:1.1,ease:'power2.inOut',onUpdate(){VS=o.v;applyView();}});
}

const STEP=.5,GOAL=[6,1],BLOCKED=new Set(BASE_BLOCKED);
const LEVELS=opts.levels.map(L=>({...L}));
let LV=0,MAXM=12,won=false;
const key=(x,z)=>x+','+z,same=(a,b)=>a[0]===b[0]&&a[1]===b[1],topAt=t=>topOf[key(t[0],t[1])];
function walkable(x,z,open){const k=key(x,z);if(!(k in topOf)||BLOCKED.has(k))return false;if(k==='4,2'&&!open)return false;return true;}
function stepOK(a,b,open){return walkable(b[0],b[1],open)&&Math.abs(topAt(a)-topAt(b))<=.5;}

/* goal beacon on the high slab, behind the gate */
{
  const g=new THREE.Group();g.position.set(GOAL[0]+.5,1,GOAL[1]+.5);g.scale.set(1/K,1,1/K);world.add(g);
  const beam=new THREE.Mesh(new THREE.CylinderGeometry(.2,.3,2.6,16,1,true),new THREE.MeshBasicMaterial({color:0xffe08a,transparent:true,opacity:.22,depthWrite:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide}));beam.position.y=1.3;g.add(beam);
  const ringG=new THREE.Mesh(new THREE.RingGeometry(.3,.42,28),new THREE.MeshBasicMaterial({color:0xffd34d,transparent:true,opacity:.9,depthWrite:false}));ringG.rotation.x=-Math.PI/2;ringG.position.y=.04;g.add(ringG);
  const star=new THREE.Sprite(new THREE.SpriteMaterial({map:starTex,transparent:true,depthWrite:false,color:0xffd34d}));star.scale.setScalar(.7);star.position.y=1.1;g.add(star);
  gsap.to(star.position,{y:1.35,duration:1.2,yoyo:true,repeat:-1,ease:'sine.inOut'});
  gsap.to(star.scale,{x:.5,y:.5,duration:1.2,yoyo:true,repeat:-1,ease:'sine.inOut'});
  gsap.to(beam.material,{opacity:.1,duration:1.6,yoyo:true,repeat:-1,ease:'sine.inOut'});
}

/* levers and stones are rebuilt for every level */
let stones=[],levers=[];
function makeLever(t){
  const g=new THREE.Group();g.position.set(t[0]+.3,topAt(t),t[1]+.3);g.scale.set(1/K,1,1/K);world.add(g);
  const ped=new THREE.Mesh(bevelBox(.44,.46,.44,.05),stoneMat);ped.position.y=.23;ped.castShadow=ped.receiveShadow=true;g.add(ped);addOutline(ped,.028,STONE_OL);
  const mc=new THREE.Mesh(new THREE.SphereGeometry(.5,14,8),mossMat);mc.scale.set(.46,.3,.46);mc.position.y=.48;mc.castShadow=true;g.add(mc);addOutline(mc,.02,MOSS_OL);
  const pivot=new THREE.Group();pivot.position.y=.52;g.add(pivot);
  const st=new THREE.Mesh(new THREE.CylinderGeometry(.05,.06,.78,8),woodMat);st.position.y=.39;st.castShadow=true;pivot.add(st);addOutline(st,.025,0x3a2c33);
  const kn=new THREE.Mesh(new THREE.SphereGeometry(.12,14,10),knobMat);kn.position.y=.82;kn.castShadow=true;pivot.add(kn);addOutline(kn,.03,0x5a1c0c);
  pivot.rotation.z=.6;
  return {g,pivot,t};
}
function makeStone(t){const g=stoneBlock(t[0]+.5,t[1]+.5,.86,glyphMat,1,0);g.scale.set(1.1/K,1.1,1.1/K);g.position.y=STONE_Y*1.1+topAt(t);return {g,t};}
const SY=STONE_Y*1.1;

/* state */
let phase='plan',moves=[],wPos=[...W0],rt=null,gateOpen=false;
/* Attract mode. The title screen's reel drives the game itself, so a run must
   not open a card, count as a solve, or tell the server anything. */
let demo=false;
/** The reel is heard too, only quieter — see audio.duck. */
const snd=(k,...a)=>{sfx[k]?.(...a);};
const stepsEl=document.getElementById('steps'),panel=document.getElementById('panel'),titleEl=document.getElementById('ltitle');
ghost.userData.ang=ghost.rotation.y;rabbit.userData.ang=rabbit.rotation.y;
const whiteY=t=>topAt(t)+(LEVELS[LV].stones.some(s=>same(s,t))?.95:0);
function hud(){stepsEl.textContent='steps '+moves.length+' / '+MAXM;}
function hop(rab,from,to,y0,y1,dur,T,t0){
  const dx=to[0]-from[0],dz=to[1]-from[1];
  let d=Math.atan2(dx,dz)-rab.userData.ang;while(d>Math.PI)d-=TAU;while(d<-Math.PI)d+=TAU;rab.userData.ang+=d;
  const b=rab.userData.body;
  T.to(rab.rotation,{y:rab.userData.ang,duration:.12,ease:'power2.out'},t0);
  T.to(b.scale,{x:1.1,y:.82,z:1.1,duration:.06},t0);
  T.to(b.scale,{x:.94,y:1.14,z:.94,duration:.08},t0+.06);
  T.to(rab.position,{x:to[0]+.5,z:to[1]+.5,duration:dur*.8,ease:'power1.inOut'},t0+.04);
  const peak=Math.max(y0,y1)+.3;
  T.to(rab.position,{y:peak,duration:dur*.4,ease:'power2.out'},t0+.04);
  T.to(rab.position,{y:y1,duration:dur*.4,ease:'power2.in'},t0+.04+dur*.4);
  T.to(b.scale,{x:1,y:1,z:1,duration:.14,ease:'back.out(2)'},t0+.04+dur*.8);
}
function nudge(rab,m){const d=DIRS[m];gsap.timeline().to(rab.position,{x:'+='+d[0]*.18,z:'+='+d[1]*.18,duration:.08,yoyo:true,repeat:1,ease:'power1.out'});}
function tileOfMove(i){let c=[...W0];for(let k=0;k<i;k++){c=[c[0]+DIRS[moves[k]][0],c[1]+DIRS[moves[k]][1]];}return c;}
function mark(i,on){const m=markers[i];if(!m)return;if(on){const t=i===0?W0:tileOfMove(i);m.position.set(t[0]+.5,topAt(t)+.045,t[1]+.5);}gsap.to(m.scale,{x:on?1:0,y:on?1:0,z:on?1:0,duration:on?.3:.2,ease:on?'back.out(2)':'power2.in'});}
const pbEl=document.getElementById('pb');
function showPanel(title,text,btn){document.getElementById('pt').textContent=title;document.getElementById('pp').textContent=text;pbEl.textContent=btn;panel.style.display='flex';gsap.fromTo('#panel .card',{y:20,opacity:0},{y:0,opacity:1,duration:.4,ease:'back.out(1.6)'});}

/* the hop, undo or merge in flight; a level change must cancel it or its finish lands on the new level */
let animT=null;
function tryMove(m){
  if(phase!=='plan')return false;
  if(!demo&&opts.canMove&&!opts.canMove(m,moves.length)){snd('bump');nudge(ghost,m);return false;}
  const d=DIRS[m],n=[wPos[0]+d[0],wPos[1]+d[1]];
  if(!stepOK(wPos,n,false)){snd('bump');nudge(ghost,m);return false;}
  if(moves.length>=MAXM){snd('bump');say('no steps left, undo or restart','w');nudge(ghost,m);return false;}
  phase='anim';moves.push(m);hud();snd('hop',true);if(!demo)opts.onMove?.(m,moves.length);
  const T=animT=gsap.timeline({onComplete(){wPos=n;phase='plan';mark(moves.length,true);if(same(n,B0))merge();}});
  hop(ghost,wPos,n,whiteY(wPos),whiteY(n),.3,T,0);
  return true;
}
function undo(){
  if(phase!=='plan'||!moves.length)return;
  phase='anim';snd('undo');const m=moves.pop(),prev=[wPos[0]-DIRS[m][0],wPos[1]-DIRS[m][1]];hud();
  mark(moves.length+1,false);
  const T=animT=gsap.timeline({onComplete(){wPos=prev;phase='plan';}});
  hop(ghost,wPos,prev,whiteY(wPos),whiteY(prev),.26,T,0);
}

function simulate(){
  const L=LEVELS[LV],inv=[...moves].reverse().map(m=>OPP[m]);
  let pos=[...B0],st=L.stones.map(t=>({p:[...t],alive:true})),pulled=new Set(),open=false,steps=[],fail=null;
  const leverAt=t=>L.levers.findIndex(l=>same(l,t));
  for(const m of inv){
    const d=DIRS[m],n=[pos[0]+d[0],pos[1]+d[1]],ev={m,from:[...pos],to:n,push:null,lever:-1,open:false};
    if(!stepOK(pos,n,open)){fail='blocked';ev.fail=true;steps.push(ev);break;}
    const si=st.findIndex(o=>o.alive&&same(o.p,n));
    if(si>=0){
      const s2=[n[0]+d[0],n[1]+d[1]],k2=key(s2[0],s2[1]);
      if(k2 in topOf){
        if(BLOCKED.has(k2)||(k2==='4,2'&&!open)||Math.abs(topAt(n)-topAt(s2))>.5||st.some(o=>o.alive&&same(o.p,s2))||leverAt(s2)>=0){fail='stuck';ev.fail=true;steps.push(ev);break;}
        ev.push={i:si,to:s2,fall:false};
      }else ev.push={i:si,to:s2,fall:true};
      st[si].p=s2;if(ev.push.fall)st[si].alive=false;
    }
    const li=leverAt(n);
    if(li>=0&&!pulled.has(li)){pulled.add(li);ev.lever=li;if(pulled.size===L.levers.length){open=true;ev.open=true;}}
    steps.push(ev);pos=n;
  }
  let path=null;
  if(!fail){
    if(!open)fail='shut';
    else{
      const block=new Set(st.filter(o=>o.alive).map(o=>key(o.p[0],o.p[1])));
      const q=[[pos,[]]],seen=new Set([key(pos[0],pos[1])]);
      while(q.length&&!path){const [p,pp]=q.shift();if(same(p,GOAL)){path=pp;break;}
        for(const m of ['N','E','S','W']){const n=[p[0]+DIRS[m][0],p[1]+DIRS[m][1]],k=key(n[0],n[1]);
          if(seen.has(k)||!stepOK(p,n,true)||block.has(k))continue;seen.add(k);q.push([n,[...pp,m]]);}}
      if(!path)fail='goalblocked';
    }
  }
  return {steps,fail,pos,path};
}

function merge(){
  phase='merge';
  const T=animT=gsap.timeline({onComplete:replay});
  snd('merge');
  say('…and slips back into its body','b');
  T.to(ghost.userData.body.scale,{x:0,y:0,z:0,duration:.4,ease:'power2.in'},0);
  T.to(glow.material,{opacity:0,duration:.4},0);
  T.set(orb.position,{x:B0[0]+.5,y:.7,z:B0[1]+.5},0);
  T.to(orb.material,{opacity:1,duration:.2},.2);
  T.to(rabbit.userData.body.scale,{x:1.25,y:.8,z:1.25,duration:.12,ease:'power2.out'},.3);
  T.to(orb.material,{opacity:0,duration:.35},.42);
  T.to(rabbit.userData.body.scale,{x:1,y:1,z:1,duration:.5,ease:'elastic.out(1,.5)'},.42);
  // the spirit lands, and the rabbit wakes
  T.call(()=>{setSleep(false,true);snd('wake');say('the rabbit wakes up!','b');},null,.42);
  T.to({},{duration:.85},.42);
}
function replay(){
  phase='replay';const sim=simulate(),n=moves.length;
  rt=gsap.timeline();let t=0;
  rt.call(say,['it walks your route backwards','b'],null,0);t=.15;
  sim.steps.forEach((ev,i)=>{
    if(ev.fail){rt.call(()=>{snd('bump');nudge(rabbit,ev.m);},null,t);t+=.5;return;}
    rt.call(()=>snd('hop',false),null,t);
    hop(rabbit,ev.from,ev.to,topAt(ev.from),topAt(ev.to),STEP,rt,t);
    rt.to(markers[n-i].scale,{x:0,y:0,z:0,duration:.25},t+STEP*.6);
    if(ev.push){
      const sg=stones[ev.push.i].g;
      rt.call(()=>snd(ev.push.fall?'fall':'push'),null,t+.04);
      rt.to(sg.position,{x:ev.push.to[0]+.5,z:ev.push.to[1]+.5,y:ev.push.fall?SY:SY+topAt(ev.push.to),duration:STEP*.8,ease:'power1.inOut'},t+.05);
      if(ev.push.fall){rt.to(sg.position,{y:-7,duration:1.2,ease:'power2.in'},t+STEP*.85+.05);rt.to(sg.rotation,{x:1.3,z:.7,duration:1.2,ease:'power1.in'},t+STEP*.85+.05);rt.to(sg.scale,{x:0,y:0,z:0,duration:.45,ease:'power2.in'},t+STEP*.85+.8);rt.set(sg,{visible:false},t+STEP*.85+1.26);}
    }
    if(ev.lever>=0){
      rt.call(()=>snd('lever'),null,t+STEP*.7);
      rt.to(levers[ev.lever].pivot.rotation,{z:-.6,duration:.4,ease:'back.out(2.5)'},t+STEP*.7);
      if(!ev.open)rt.call(()=>say('click! '+(LEVELS[LV].levers.length-1)+' more','none'),null,t+STEP*.7);
    }
    if(ev.open){
      rt.call(()=>{gateOpen=true;snd('gate');say('the gate opens!','none');},null,t+STEP*.7);
      bamboo.forEach((b,k)=>rt.to(b.position,{y:-2.6,duration:.8,ease:'power2.in'},t+STEP*.7+k*.08));
    }
    t+=STEP;
  });
  t+=.35;
  const lose=(title,text,cap)=>rt.call(()=>{phase='end';won=false;snd('lose');say(cap,'b');if(!demo)showPanel(title,text,'try again');},null,t);
  if(sim.fail==='stuck'){lose('the stones jammed','A stone could not be pushed any further. Try another route.','a stone is stuck');return;}
  if(sim.fail==='blocked'){lose('the rabbit got stuck','The rabbit cannot go that way. Try another route.','the rabbit cannot go that way');return;}
  if(sim.fail==='shut'){const nl=LEVELS[LV].levers.length;lose('the gate stays shut',nl>1?'The rabbit has to step on all '+nl+' levers. Your route decides where it goes.':'The rabbit never touched the lever. Your route decides where it goes.','the gate stays shut');return;}
  if(sim.fail==='goalblocked'){lose('a stone is in the way','The gate is open, but a stone blocks the way through. Try another route.','the way is blocked');return;}
  // the gate is open: rabbit walks through it to the glowing star
  t+=.1;
  let cur=[...sim.pos];
  rt.call(()=>say('through the gate!','none'),null,t);
  sim.path.forEach(m=>{const nx=[cur[0]+DIRS[m][0],cur[1]+DIRS[m][1]];hop(rabbit,cur,nx,topAt(cur),topAt(nx),.42,rt,t);cur=nx;t+=.42;});
  t+=.3;
  rt.call(()=>{
    phase='end';won=true;snd('win');say('solved!','none');
    for(let k=0;k<sparkles.length;k++)gsap.fromTo(sparkles[k].scale,{x:.9,y:.9},{x:.2,y:.2,duration:1.2,ease:'power2.out',delay:k*.05});
    if(demo)return;   // the reel is showing the game off; nothing about it counts
    markSolved(LV);
    const last=LV>=LEVELS.length-1;
    const res={index:LV,level:LEVELS[LV],steps:moves.length,moves:moves.slice()};
    const card=opts.onSolved?.(res);
    if(card===false)return;   // the host draws its own scorecard
    showPanel(card?.title??(last?'all levels solved':'level complete'),
              card?.text??('The rabbit walked through the gate. Solved in '+moves.length+' steps.'),
              card?.button??(last?'play again':'next level'));
  },null,t);
}

function loadLevel(i,o){
  LV=i;const L=LEVELS[i];MAXM=L.max;
  if(palReady)applyTheme(L.theme||'meadow');
  buildLevelProps(L);
  const vKey=JSON.stringify(L.view||null);
  if(o?.keepView!==true||vKey!==lastViewKey)setView(L,started&&!o?.instant&&o?.keepView!==true);
  lastViewKey=vKey;
  W0.splice(0,2,L.S[0],L.S[1]);B0.splice(0,2,L.B[0],L.B[1]);
  stones.forEach(o=>world.remove(o.g));levers.forEach(o=>world.remove(o.g));
  stones=L.stones.map(makeStone);levers=L.levers.map(makeLever);
  titleEl.textContent='Level '+(i+1)+' · '+L.name;
  reset();
}
function reset(){
  if(rt){rt.kill();rt=null;}
  if(animT){animT.kill();animT=null;}
  const L=LEVELS[LV];
  gsap.killTweensOf([ghost.position,ghost.rotation,ghost.userData.body.scale,rabbit.position,rabbit.rotation,rabbit.userData.body.scale,glow.material,orb.material,...bamboo.map(b=>b.position),...markers.map(m=>m.scale),...stones.flatMap(o=>[o.g.position,o.g.rotation,o.g.scale]),...levers.map(o=>o.pivot.rotation)]);
  phase='plan';won=false;moves=[];wPos=[...W0];gateOpen=false;hud();
  panel.style.display='none';
  ghost.position.set(W0[0]+.5,whiteY(W0),W0[1]+.5);ghost.rotation.y=-Math.PI/2;ghost.userData.ang=-Math.PI/2;ghost.userData.body.scale.set(1,1,1);glow.material.opacity=.3;
  rabbit.position.set(B0[0]+.5,topAt(B0),B0[1]+.5);rabbit.rotation.y=Math.PI/4;rabbit.userData.ang=Math.PI/4;rabbit.userData.body.scale.set(1,1,1);
  setSleep(true,false);   // every level starts with the rabbit fast asleep
  stones.forEach(o=>{o.g.visible=true;o.g.position.set(o.t[0]+.5,SY+topAt(o.t),o.t[1]+.5);o.g.rotation.set(0,0,0);o.g.scale.set(1.1/K,1.1,1.1/K);});
  levers.forEach(o=>o.pivot.rotation.z=.6);
  bamboo.forEach(b=>b.position.y=.5);orb.material.opacity=0;
  markers.forEach(m=>m.scale.set(0,0,0));mark(0,true);
  say(L.hint,'w');
}
let started=false,palReady=false,lastViewKey=null;
loadLevel(Math.min(LEVELS.length-1,Math.max(0,opts.startIndex|0)));started=true;

/* colour picker: every component can be recoloured */
const sh=(hex,dl)=>'#'+new THREE.Color(hex).offsetHSL(0,0,dl).getHexString();
const setMat=(m,hex)=>m.color.set(hex);
const rootS=document.documentElement.style;
const PAL=[
 ['Land',[
  ['Grass',()=>grassMat,'#'+grassMat.color.getHexString(),h=>{setMat(grassMat,h);setMat(fringeMat,sh(h,.1));}],
  ['Earth sides',()=>dirtMat,'#'+dirtMat.color.getHexString(),h=>setMat(dirtMat,h)],
  ['Floating rock',()=>rockMat,'#'+rockMat.color.getHexString(),h=>setMat(rockMat,h)],
  ['Pond water',()=>waterMat,'#'+waterMat.color.getHexString(),h=>setMat(waterMat,h)],
  ['Moss',()=>mossMat,'#'+mossMat.color.getHexString(),h=>setMat(mossMat,h)],
 ]],
 ['Ruins',[
  ['Arch stone',()=>archMat,'#'+archMat.color.getHexString(),h=>setMat(archMat,h)],
  ['Pushable stone',null,'#f0c98a',h=>paintGlyph(h)],
  ['Pedestal',()=>stoneMat,'#'+stoneMat.color.getHexString(),h=>setMat(stoneMat,h)],
  ['Bamboo gate',()=>bambooMat,'#'+bambooMat.color.getHexString(),h=>{setMat(bambooMat,h);setMat(nodeMat,sh(h,-.17));}],
 ]],
 ['Plants',[
  ['Teal trees',null,'#'+leafMats[1].color.getHexString(),h=>{setMat(leafMats[1],h);setMat(leafMats[0],sh(h,-.07));setMat(leafMats[2],sh(h,-.13));}],
  ['Blossom light',null,'#'+blossom[1].color.getHexString(),h=>setMat(blossom[1],h)],
  ['Blossom dark',null,'#'+blossom[0].color.getHexString(),h=>{setMat(blossom[0],h);setMat(blossom[2],sh(h,-.07));}],
  ['Mushroom caps',()=>mushMat,'#'+mushMat.color.getHexString(),h=>setMat(mushMat,h)],
 ]],
 ['Little things',[
  ['Lever knob',()=>knobMat,'#'+knobMat.color.getHexString(),h=>setMat(knobMat,h)],
  ['Lever and wood',()=>woodMat,'#'+woodMat.color.getHexString(),h=>setMat(woodMat,h)],
  ['Lantern glass',()=>lampMat,'#'+lampMat.color.getHexString(),h=>{setMat(lampMat,h);lampMat.emissive.set(h);}],
  ['Lantern roof',()=>roofMat,'#'+roofMat.color.getHexString(),h=>setMat(roofMat,h)],
 ]],
 ['Rabbits',[
  ['Ghost',null,'#'+ghost.userData.fur.color.getHexString(),h=>setMat(ghost.userData.fur,h)],
  ['Ghost scarf',null,'#'+ghost.userData.scarf.color.getHexString(),h=>setMat(ghost.userData.scarf,h)],
  ['Sleeping rabbit',null,'#'+rabbit.userData.fur.color.getHexString(),h=>setMat(rabbit.userData.fur,h)],
  ['Rabbit scarf',null,'#'+rabbit.userData.scarf.color.getHexString(),h=>setMat(rabbit.userData.scarf,h)],
 ]],
 ['Sky',[
  ['Sky top',null,'#5cc4f0',h=>{rootS.setProperty('--sk1',h);waterMat.uniforms.skyTop.value.set(h);}],
  ['Sky middle',null,'#9ddcf6',h=>{rootS.setProperty('--sk2',h);waterMat.uniforms.skyLow.value.set(h);}],
  ['Sky bottom',null,'#e2f7f6',h=>rootS.setProperty('--sk3',h)],
  ['Clouds',()=>cloudMat,'#'+cloudMat.color.getHexString(),h=>setMat(cloudMat,h)],
 ]],
];
// the colours chosen by the player, now the permanent defaults
const BAKED={'Grass':'#16530e','Earth sides':'#bb9868','Floating rock':'#605757','Moss':'#212b18','Pond water':'#62cdf0','Arch stone':'#d7bd84','Pushable stone':'#f0c98a','Pedestal':'#e0b167','Bamboo gate':'#1daa0e','Teal trees':'#80eaff','Blossom light':'#f48bd8','Blossom dark':'#fb6084','Mushroom caps':'#bc2929','Lever knob':'#e6ab98','Lever and wood':'#5c2900','Lantern glass':'#ffb624','Lantern roof':'#e4572e','Ghost':'#a8dcff','Ghost scarf':'#ffd9a8','Sleeping rabbit':'#0a0a0b','Rabbit scarf':'#ffa23c','Sky top':'#2bbaf7','Sky middle':'#9ddcf6','Sky bottom':'#e2f7f6','Clouds':'#ffffff'};
const cp=document.getElementById('cpanel');
const defaults={},current={};
// colours are kept in three places, so they survive reloads even where one of them is blocked
const CKEY='rabbit-colors',WN='#rc=';
function loadSaved(){
  const tries=[()=>localStorage.getItem(CKEY),()=>sessionStorage.getItem(CKEY),()=>window.name.startsWith(WN)?window.name.slice(WN.length):null];
  for(const t of tries){try{const v=t();if(v){const o=JSON.parse(v);if(o&&typeof o==='object'&&Object.keys(o).length)return o;}}catch(e){}}
  return {};
}
let saved=loadSaved();
cp.innerHTML='<h3>choose colors</h3>';
const inputs={};
PAL.forEach(([grp,items])=>{
  const gd=document.createElement('div');gd.className='grp';gd.textContent=grp;cp.appendChild(gd);
  items.forEach(([name,,def,apply])=>{
    def=BAKED[name]||def;defaults[name]=def;
    const lab=document.createElement('label'),sp=document.createElement('span'),inp=document.createElement('input');
    sp.textContent=name;inp.type='color';inp.value=def;inputs[name]=inp;lab.append(sp,inp);cp.appendChild(lab);
    const set=h=>{current[name]=h;apply(h);inp.value=h;};
    inp.addEventListener('input',()=>{set(inp.value);persist();});
    items.find(x=>x[0]===name).push(set);
    set(saved[name]||def);if(!saved[name])delete current[name];
  });
});
function persist(){const v=JSON.stringify(current);
  try{localStorage.setItem(CKEY,v);}catch(e){}
  try{sessionStorage.setItem(CKEY,v);}catch(e){}
  try{window.name=WN+v;}catch(e){}
}
palReady=true;applyTheme(LEVELS[LV].theme||'meadow');
const row=document.createElement('div');row.className='row';
row.innerHTML='<button class="btn" id="cReset">reset all</button><button class="btn" id="cCopy">copy colors</button>';cp.appendChild(row);
document.getElementById('cReset').addEventListener('click',()=>{PAL.forEach(([,items])=>items.forEach(it=>it[4](defaults[it[0]])));for(const k in current)delete current[k];try{localStorage.removeItem(CKEY);}catch(e){}try{sessionStorage.removeItem(CKEY);}catch(e){}try{window.name='';}catch(e){}});
document.getElementById('cCopy').addEventListener('click',e=>{
  const out=PAL.map(([g,items])=>g+':\n'+items.map(it=>'  '+it[0]+': '+(current[it[0]]||defaults[it[0]])).join('\n')).join('\n');
  const b=e.currentTarget;
  const done=()=>{b.textContent='copied!';setTimeout(()=>b.textContent='copy colors',1400);};
  try{navigator.clipboard.writeText(out).then(done,()=>{window.prompt('Copy your colors:',out);});}catch(err){window.prompt('Copy your colors:',out);}
});
document.getElementById('bColors').addEventListener('click',()=>{lp.style.display='none';cp.style.display=cp.style.display==='block'?'none':'block';});

/* level picker */
const lp=document.getElementById('lpanel');
const SOLVED_KEY='rabbit-solved:'+(opts.saveKey||'campaign');
let solvedSet=new Set();try{solvedSet=new Set(JSON.parse(localStorage.getItem(SOLVED_KEY)||'[]'));}catch(e){}
function markSolved(i){solvedSet.add(i);try{localStorage.setItem(SOLVED_KEY,JSON.stringify([...solvedSet]));}catch(e){}}
function buildLevelList(){
  lp.innerHTML='<h3>choose a level</h3>';
  LEVELS.forEach((L,i)=>{
    const b=document.createElement('button');b.className='btn lv'+(i===LV?' cur':'');
    b.innerHTML='<b>'+(i+1)+'</b><span>'+L.name+'</span><span class="st">'+(solvedSet.has(i)?'★':'')+'</span>';
    b.addEventListener('click',()=>{lp.style.display='none';loadLevel(i);});
    lp.appendChild(b);
  });
}
if(LEVELS.length<2)document.getElementById('bLevels').style.display='none';
document.getElementById('bLevels').addEventListener('click',()=>{cp.style.display='none';if(lp.style.display==='block'){lp.style.display='none';return;}buildLevelList();lp.style.display='block';});
const paused=()=>!!opts.isPaused?.();
window.addEventListener('keydown',e=>{if(paused())return;if(e.key===']'&&LV<LEVELS.length-1)loadLevel(LV+1);if(e.key==='['&&LV>0)loadLevel(LV-1);});

/* input */
const KEYS={ArrowUp:'N',ArrowRight:'E',ArrowDown:'S',ArrowLeft:'W',w:'N',d:'E',s:'S',a:'W',W:'N',D:'E',S:'S',A:'W'};
window.addEventListener('keydown',e=>{
  if(paused())return;
  if(e.key==='z'||e.key==='Z'||e.key==='Backspace'){e.preventDefault();undo();return;}
  if(e.key==='r'||e.key==='R'){reset();return;}
  if(e.key==='Enter'&&phase==='end'){reset();return;}
  const m=KEYS[e.key];if(m){e.preventDefault();tryMove(m);}
});
document.querySelectorAll('.pad .btn').forEach(b=>b.addEventListener('click',()=>{if(!paused())tryMove(b.dataset.d);}));
// tap or click anywhere: the rabbit steps toward it, the way most isometric games do it
const SV={N:[1,-1],E:[1,1],S:[-1,1],W:[-1,-1]};
cvs.addEventListener('pointerdown',e=>{
  if(paused()||phase!=='plan')return;
  const v=new THREE.Vector3();ghost.getWorldPosition(v);v.y+=.5;v.project(cam);
  const px=(v.x+1)/2*window.innerWidth,py=(1-v.y)/2*window.innerHeight,dx=e.clientX-px,dy=e.clientY-py;
  if(Math.hypot(dx,dy)<28)return;
  let best='N',bd=-1e9;for(const k in SV){const d=dx*SV[k][0]+dy*SV[k][1];if(d>bd){bd=d;best=k;}}
  tryMove(best);
});
{
  const sb=document.getElementById('bSound');
  if(sb){
    audio.watch(on=>{sb.textContent=on?'sound':'muted';sb.setAttribute('aria-pressed',String(on));});
    sb.addEventListener('click',()=>{audio.begin();audio.toggle();sfx.ui();});
  }
}
document.getElementById('bUndo').addEventListener('click',undo);
document.getElementById('bReset').addEventListener('click',reset);
pbEl.addEventListener('click',()=>{
  if(won&&opts.onPanelButton&&opts.onPanelButton({index:LV,moves:moves.slice()}))return;
  if(won&&LV<LEVELS.length-1)loadLevel(LV+1);else if(won)loadLevel(0);else reset();
});
// test hook: #auto=WWWWWNE plays those steps
{const am=/[#&]auto=([NESW]+)/.exec(location.hash);if(am){const q=am[1].split('');let wait=1.2;gsap.ticker.add((time,dt)=>{wait-=dt/1000;if(wait<=0&&phase==='plan'&&q.length){if(tryMove(q[0]))q.shift();else q.shift();wait=.1;}});}}

/* idle life that never stops */
if(!reduce){
  // only the ghost gets the standard idle loop; the rabbit's breathing belongs to setSleep
  [ghost].forEach((r,i)=>{
    gsap.to(r.userData.breath.scale,{y:1.035,x:.985,z:.985,duration:1.3+i*.2,yoyo:true,repeat:-1,ease:'sine.inOut'});
    r.userData.ears.forEach((e,k)=>gsap.to(e.rotation,{z:e.rotation.z+(k%2?-.07:.07),duration:1.9+k*.3+i*.4,yoyo:true,repeat:-1,ease:'sine.inOut'}));
  });
  gsap.to(ghost.userData.floatG.position,{y:GHOST_HOVER+.1,duration:1.4,yoyo:true,repeat:-1,ease:'sine.inOut'});
  treeList.forEach((c,i)=>gsap.to(c.rotation,{z:.02,x:.012,duration:3+i*.5,yoyo:true,repeat:-1,ease:'sine.inOut'}));
  vines.forEach((v,i)=>gsap.to(v.rotation,{z:.12,x:.08,duration:2.2+i*.3,yoyo:true,repeat:-1,ease:'sine.inOut',delay:i*.2}));
  gsap.to(ring.rotation,{z:TAU,duration:14,repeat:-1,ease:'none'});
  gsap.from(world.position,{y:-2.4,duration:1.7,ease:'power3.out'});
  gsap.from(world.rotation,{y:-.35,duration:1.9,ease:'power3.out'});
}

/* parallax */
const rx=gsap.quickTo(world.rotation,'x',{duration:1.2,ease:'power3'}),ry=gsap.quickTo(world.rotation,'y',{duration:1.2,ease:'power3'});
if(!reduce)window.addEventListener('pointermove',e=>{const nx=e.clientX/window.innerWidth-.5,ny=e.clientY/window.innerHeight-.5;ry(nx*.09);rx(ny*.035);});

/* paper grain */
{
  const c=document.createElement('canvas');c.width=c.height=256;const g=c.getContext('2d'),id=g.createImageData(256,256),r=rng(5);
  for(let i=0;i<id.data.length;i+=4){const v=r()>.5?255:30;id.data[i]=v;id.data[i+1]=v*.97;id.data[i+2]=v*.9;id.data[i+3]=Math.floor(r()*46);}
  g.putImageData(id,0,0);document.getElementById('grain').style.backgroundImage='url('+c.toDataURL()+')';
}

/* render */
const clock=new THREE.Clock();
function frame(){
  const dt=Math.min(.05,clock.getDelta()),t=clock.elapsedTime;
  clouds.forEach(c=>{
    c.position.addScaledVector(Rv,c.userData.v*dt*(reduce?0:1));
    const sx=new THREE.Vector3().subVectors(c.position,T).dot(Rv);
    if(sx>36)c.position.addScaledVector(Rv,-72);
  });
  birds.forEach(b=>{
    const u=b.userData;u.a+=u.sp*dt*(reduce?0:1);
    b.position.set(T.x+Math.cos(u.a)*u.rad,u.h+Math.sin(u.a*3)*.3,T.z+Math.sin(u.a)*u.rad);
    b.rotation.y=-u.a;const f=Math.sin(t*9+u.a*5)*.7;u.l.rotation.z=f;u.r.rotation.z=-f;
  });
  motes.forEach(m=>{const u=m.userData;m.position.y+=u.v*dt*(reduce?0:1);m.position.x+=Math.sin(t*.5+u.ph)*.2*dt*(reduce?0:1);if(m.position.y>6)m.position.y=-1;m.material.opacity=.45+.35*Math.sin(t*1.5+u.ph);});
  tickFlakes(dt,t);
  if(waterMeshes.length){
    const u=waterMat.uniforms;u.time.value=t;
    const sz=renderer.getDrawingBufferSize(new THREE.Vector2()),q=LOW?.4:.6,rw=Math.max(256,Math.round(sz.x*q)),rh=Math.max(256,Math.round(sz.y*q));
    if(reflRT.width!==rw||reflRT.height!==rh)reflRT.setSize(rw,rh);
    ['left','right','top','bottom','near','far'].forEach(k=>reflCam[k]=cam[k]);reflCam.updateProjectionMatrix();
    reflCam.position.set(cam.position.x,2*WATER_Y-cam.position.y,cam.position.z);
    reflCam.up.set(0,-1,0);reflCam.lookAt(T.x,2*WATER_Y-T.y,T.z);reflCam.updateMatrixWorld();
    u.reflM.value.copy(reflCam.projectionMatrix).multiply(reflCam.matrixWorldInverse);
    u.camDir.value.copy(cam.position).sub(T).normalize();
    waterMeshes.forEach(m=>m.visible=false);
    renderer.clippingPlanes=[reflClip];renderer.shadowMap.autoUpdate=false;
    renderer.setRenderTarget(reflRT);renderer.clear();renderer.render(scene,reflCam);renderer.setRenderTarget(null);
    renderer.clippingPlanes=[];renderer.shadowMap.autoUpdate=true;
    waterMeshes.forEach(m=>m.visible=true);
  }
  renderer.render(scene,cam);
}
gsap.ticker.add(frame);
/* ---------- edit mode: pick tiles straight out of the scene ---------- */
const EDIT_Z1=EDITABLE_Z0+MAX_ROWS-1;
const edit={on:false,onPick:null};
const pickers=[];
{
  const geo=new THREE.PlaneGeometry(1,1),mat0=new THREE.MeshBasicMaterial({visible:false});
  for(let z=1;z<=EDIT_Z1;z++)for(let x=0;x<GRID_W;x++){
    const m=new THREE.Mesh(geo,mat0);
    m.rotation.x=-Math.PI/2;m.position.set(x+.5,.02,z+.5);
    m.userData.t=[x,z];world.add(m);pickers.push(m);
  }
}
// the square that follows your finger
const hi=new THREE.Mesh(new THREE.PlaneGeometry(.94,.94),
  new THREE.MeshBasicMaterial({color:0xfffdf4,transparent:true,opacity:.42,depthWrite:false}));
hi.rotation.x=-Math.PI/2;hi.visible=false;world.add(hi);
const hiEdge=new THREE.Mesh(new THREE.PlaneGeometry(.94,.94),
  new THREE.MeshBasicMaterial({color:0x2b5572,transparent:true,opacity:.5,depthWrite:false,wireframe:true}));
hiEdge.rotation.x=-Math.PI/2;hiEdge.visible=false;world.add(hiEdge);

/** Park each picker on top of whatever that tile has become. */
function syncPickers(){
  for(const m of pickers){
    const k=key(m.userData.t[0],m.userData.t[1]);
    m.position.y=((k in topOf)?topOf[k]:0)+.02;
  }
}
const ray=new THREE.Raycaster(),ndc=new THREE.Vector2();
function tileAt(cx,cy){
  const r=cvs.getBoundingClientRect();
  ndc.x=((cx-r.left)/r.width)*2-1;
  ndc.y=-((cy-r.top)/r.height)*2+1;
  ray.setFromCamera(ndc,cam);
  const hit=ray.intersectObjects(pickers,false)[0];
  return hit?hit.object.userData.t:null;
}
function showHover(t){
  const on=!!t&&edit.on;
  hi.visible=hiEdge.visible=on;
  if(!on)return;
  const k=key(t[0],t[1]),y=((k in topOf)?topOf[k]:0)+.03;
  hi.position.set(t[0]+.5,y,t[1]+.5);
  hiEdge.position.set(t[0]+.5,y+.002,t[1]+.5);
}
/*
 * In the builder the sky is yours to move around: drag to pan, wheel or pinch
 * to zoom. A press that stays put is a tap and places a block; one that moves
 * is a drag and only moves the view.
 */
const camUp=new THREE.Vector3().copy(Uv).addScaledVector(V,-Uv.dot(V)).normalize();
const touches=new Map();let drag=null,pinch=0;
const unitsPerPx=()=>(cam.top-cam.bottom)/Math.max(1,cvs.getBoundingClientRect().height);
function panBy(dx,dy){const s=unitsPerPx();PAN.addScaledVector(Rv,-dx*s).addScaledVector(camUp,dy*s);if(PAN.length()>16)PAN.setLength(16);applyView();}
function zoomBy(f){EZ=Math.min(2.2,Math.max(.55,EZ*f));applyView();}
cvs.addEventListener('pointermove',e=>{
  if(!edit.on)return;
  if(touches.has(e.pointerId)){
    const prev=touches.get(e.pointerId);touches.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(touches.size>=2){const [a,b]=[...touches.values()];const d=Math.hypot(a.x-b.x,a.y-b.y);if(pinch)zoomBy(pinch/d);pinch=d;if(drag)drag.moved=true;return;}
    if(drag&&drag.id===e.pointerId){
      if(!drag.moved&&Math.hypot(e.clientX-drag.x0,e.clientY-drag.y0)>8)drag.moved=true;
      if(drag.moved){panBy(e.clientX-prev.x,e.clientY-prev.y);showHover(null);return;}
    }
  }
  showHover(tileAt(e.clientX,e.clientY));
});
cvs.addEventListener('pointerleave',()=>showHover(null));
cvs.addEventListener('pointerdown',e=>{
  if(!edit.on)return;
  touches.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(touches.size===1)drag={id:e.pointerId,x0:e.clientX,y0:e.clientY,moved:false};
  else pinch=0;
  try{cvs.setPointerCapture(e.pointerId);}catch(err){}
});
const endTouch=e=>{
  if(!touches.has(e.pointerId))return;
  touches.delete(e.pointerId);if(touches.size<2)pinch=0;
  if(!edit.on||!drag||drag.id!==e.pointerId)return;
  const tap=!drag.moved;drag=null;
  if(tap&&e.type==='pointerup'){const t=tileAt(e.clientX,e.clientY);if(t){showHover(t);edit.onPick?.(t[0],t[1]);}}
};
cvs.addEventListener('pointerup',endTouch);cvs.addEventListener('pointercancel',endTouch);
cvs.addEventListener('wheel',e=>{if(!edit.on)return;e.preventDefault();zoomBy(e.deltaY>0?1.1:1/1.1);},{passive:false});

/* ---------- level screenshots ---------- */
/*
 * A thumbnail of a level is a photograph of that level, taken by the same
 * renderer that draws the game — not a picture of it drawn by hand.
 *
 * The trick is that it never reaches the screen. The scene is swapped to the
 * level, rendered into an offscreen buffer, read back, and swapped home again
 * inside one call, so no frame is ever painted with the wrong level in it.
 * The buffer is twice the size asked for and comes back down to it, because a
 * render target gets no multisampling and the island is all long diagonals.
 */
let shotRT=null;
function shotCamera(w,h,range,vert){
  const c=new THREE.OrthographicCamera(-1,1,1,-1,-300,600);
  c.position.copy(cam.position);c.quaternion.copy(cam.quaternion);
  c.updateMatrixWorld();
  const inv=new THREE.Matrix4().copy(c.matrixWorld).invert();
  const p=new THREE.Vector3();
  let x0=1e9,x1=-1e9,y0=1e9,y1=-1e9;
  const add=(x,y,z)=>{
    p.set(x*K,y,z*K).applyMatrix4(inv);
    if(p.x<x0)x0=p.x;if(p.x>x1)x1=p.x;if(p.y<y0)y0=p.y;if(p.y>y1)y1=p.y;
  };
  for(const k in topOf){
    const [x,z]=k.split(',').map(Number),t=topOf[k];
    if(range&&(x<range[0]||x>range[2]||z<range[1]||z>range[3]))continue;
    const lo=vert?vert[0]:1.95,hi=vert?vert[1]:1.45;
    for(const dx of[0,1])for(const dz of[0,1]){add(x+dx,t-lo,z+dz);add(x+dx,t+hi,z+dz);}
  }
  if(x0>x1)return null;
  const px=(x1-x0)*.085+.2,py=(y1-y0)*.13+.2;
  x0-=px;x1+=px;y0-=py;y1+=py;
  c.left=x0;c.right=x1;c.top=y1;c.bottom=y0;c.updateProjectionMatrix();
  // The picture takes the level's own shape; the slot fits it in afterwards.
  const aw=x1-x0,ah=y1-y0;
  let pw=w,ph=Math.round(w*ah/aw);
  if(ph>h){ph=h;pw=Math.round(h*aw/ah);}
  return {c,w:Math.max(32,pw),h:Math.max(32,ph)};
}
function readShot(c,w,h){
  const rw=w*2,rh=h*2;
  if(!shotRT||shotRT.width!==rw||shotRT.height!==rh){
    shotRT?.dispose();
    shotRT=new THREE.WebGLRenderTarget(rw,rh,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});
    // The renderer's sRGB output encoding applies to the canvas only. Without
    // this the picture comes back in linear colour — the same scene, drained.
    shotRT.texture.encoding=THREE.sRGBEncoding;
  }
  renderer.setRenderTarget(shotRT);renderer.clear();renderer.render(scene,c);
  const buf=new Uint8Array(rw*rh*4);
  renderer.readRenderTargetPixels(shotRT,0,0,rw,rh,buf);
  renderer.setRenderTarget(null);
  // GL hands the rows back bottom first; the canvas wants them the other way.
  const big=document.createElement('canvas');big.width=rw;big.height=rh;
  const bg=big.getContext('2d');
  const id=bg.createImageData(rw,rh);
  const row=rw*4;
  for(let y=0;y<rh;y++)id.data.set(buf.subarray((rh-1-y)*row,(rh-y)*row),y*row);
  bg.putImageData(id,0,0);
  const out=document.createElement('canvas');out.width=w;out.height=h;
  const og=out.getContext('2d');
  og.imageSmoothingEnabled=true;og.imageSmoothingQuality='high';
  og.drawImage(big,0,0,w,h);
  return out;
}
/**
 * Put the pieces where a pose says, so a moment mid-game can be photographed.
 * Nothing here animates: every value is set outright, because the whole
 * sequence is captured inside a single call.
 */
function applyPose(p){
  gsap.killTweensOf([ghost.position,rabbit.position]);
  setSleep(!p.awake,false);
  const onTile=t=>[Math.round(t[0]),Math.round(t[1])];
  // Lift is per piece. One lift for both would carry the sleeping body up
  // into the air alongside the ghost hopping over to it.
  const gl=p.ghostLift||0,rl=p.rabbitLift||0;
  if(p.ghost){ghost.visible=true;ghost.position.set(p.ghost[0]+.5,whiteY(onTile(p.ghost))+gl,p.ghost[1]+.5);}
  else ghost.visible=false;
  if(p.rabbit){rabbit.visible=true;rabbit.position.set(p.rabbit[0]+.5,topAt(onTile(p.rabbit))+rl,p.rabbit[1]+.5);}
  else rabbit.visible=false;
  if(typeof p.face==='number'){ghost.rotation.y=p.face;rabbit.rotation.y=p.face;}
  // A still frame cannot show breathing, so the sleeping z's are placed by
  // hand; their drifting timeline has not ticked yet when a pose is captured.
  zzz.forEach((s,i)=>{
    if(p.awake||!p.rabbit){s.material.opacity=0;return;}
    s.material.opacity=.85;
    s.position.set(.4+i*.22,1.75+i*.34,0);
    s.scale.setScalar(.34+i*.1);
  });
  // 0 is a whole ghost, 1 is a ghost gone into its body, with the spark of
  // it landing in between. reset() puts all three back.
  if(typeof p.ghostFade==='number'){
    const k=Math.max(0,1-p.ghostFade);
    ghost.userData.body.scale.set(k,k,k);
    glow.material.opacity=.3*k;
    const at=p.rabbit||p.ghost;
    if(at){
      orb.position.set(at[0]+.5,topAt(onTile(at))+.7,at[1]+.5);
      orb.material.opacity=Math.sin(Math.PI*Math.min(1,p.ghostFade))*.95;
    }
  }
  const marks=p.marks||[];
  markers.forEach((m,i)=>{
    const t=marks[i];
    if(!t){m.scale.set(0,0,0);return;}
    m.position.set(t[0]+.5,topAt(t)+.045,t[1]+.5);m.scale.set(1,1,1);
  });
  (p.stones||[]).forEach((t,i)=>{
    const o=stones[i];
    if(o&&t)o.g.position.set(t[0]+.5,SY+topAt(t),t[1]+.5);
  });
  // p.lever is how far down every lever is, 0 to 1, so the pull can be caught
  // in the middle of itself; p.pulled just names the ones that are down.
  levers.forEach((o,i)=>{
    const t=typeof p.lever==='number'?p.lever:((p.pulled||[]).includes(i)?1:0);
    o.pivot.rotation.z=.6-1.2*t;
  });
  bamboo.forEach(b=>{b.position.y=p.open?-2.6:.5;});
}

/**
 * Photograph one level in a series of poses — a flip-book of the real game,
 * for the how-to. One level build serves every frame.
 */
function posed(L,list,w,h,range,vert){
  const keep=LEVELS.map(x=>({...x})),keepLV=LV,keepKey=lastViewKey;
  const T0={x:T.x,z:T.z,v:VS};
  const hidden=[];
  for(const o of scene.children){
    if(o===world||o.isLight||o===sun.target||!o.visible)continue;
    o.visible=false;hidden.push(o);
  }
  const out=[];
  try{
    LEVELS.length=0;LEVELS.push({...L});
    lastViewKey=null;
    loadLevel(0,{instant:true});
    for(const p of list){
      applyPose(p);
      const s=shotCamera(w,h,p.range||range,vert);
      out.push(s?readShot(s.c,s.w,s.h):null);
    }
  }catch(e){
    while(out.length<list.length)out.push(null);
  }finally{
    for(const o of hidden)o.visible=true;
    ghost.visible=true;rabbit.visible=true;
    zzz.forEach(s=>{s.material.opacity=0;});
    LEVELS.length=0;keep.forEach(x=>LEVELS.push(x));
    lastViewKey=null;
    loadLevel(Math.min(keepLV,LEVELS.length-1),{instant:true});
    T.x=T0.x;T.z=T0.z;VS=T0.v;applyView();
    lastViewKey=keepKey;
  }
  return out;
}

/**
 * Photograph each of these levels. Returns one canvas per level, or null
 * where it could not be done. The world is put back exactly as it was.
 */
function shots(list,w,h){
  const keep=LEVELS.map(L=>({...L})),keepLV=LV,keepKey=lastViewKey;
  const T0={x:T.x,z:T.z,v:VS};
  const out=[];
  // The sky, the clouds, the birds and the far islands are scenery for the
  // full view; in a thumbnail they are just clutter around the level.
  const hidden=[];
  for(const o of scene.children){
    if(o===world||o.isLight||o===sun.target||!o.visible)continue;
    o.visible=false;hidden.push(o);
  }
  try{
    for(const L of list){
      if(!L){out.push(null);continue;}
      LEVELS.length=0;LEVELS.push({...L});
      lastViewKey=null;
      loadLevel(0,{instant:true});
      const s=shotCamera(w,h);
      out.push(s?readShot(s.c,s.w,s.h):null);
    }
  }catch(e){
    while(out.length<list.length)out.push(null);
  }finally{
    for(const o of hidden)o.visible=true;
    LEVELS.length=0;keep.forEach(L=>LEVELS.push(L));
    lastViewKey=null;
    loadLevel(Math.min(keepLV,LEVELS.length-1),{instant:true});
    T.x=T0.x;T.z=T0.z;VS=T0.v;applyView();
    lastViewKey=keepKey;
  }
  return out;
}

window.__ready=true;
opts.onReady?.();
return {
  loadLevel:(i)=>loadLevel(Math.min(LEVELS.length-1,Math.max(0,i|0))),
  replace:(list,i)=>{LEVELS.length=0;list.forEach(L=>LEVELS.push({...L}));buildLevelList();loadLevel(Math.min(LEVELS.length-1,Math.max(0,i|0)));lastViewKey=null;syncPickers();},
  reset,
  get levelIndex(){return LV;},
  /** Redraw the world as this level without yanking the camera about. */
  preview(L){
    LEVELS.length=0;LEVELS.push({...L});
    loadLevel(0,{keepView:true});
    syncPickers();
  },
  /** Photograph levels offscreen, for the hub's thumbnails. */
  shots,
  /** Photograph one level in a series of poses, for the how-to. */
  posed,
  /**
   * Attract mode, for the title screen's reel: it loads levels and walks the
   * ghost itself, and nothing it does is recorded or shown as a card.
   */
  demo:{
    set(on){demo=!!on;audio.duck(demo);if(demo)panel.style.display='none';},
    get on(){return demo;},
    get phase(){return phase;},
    /** Swap in one level and frame it. The caller restores the real list. */
    show(L){LEVELS.length=0;LEVELS.push({...L});lastViewKey=null;loadLevel(0);},
    step:(m)=>tryMove(m),
  },
  /** Turn tile picking on or off. */
  setEdit(on,onPick){
    edit.on=!!on;edit.onPick=onPick||null;
    if(!on){showHover(null);if(PAN.lengthSq()||EZ!==1){PAN.set(0,0,0);EZ=1;applyView();}}
    syncPickers();
  },
};
}
