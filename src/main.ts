import * as THREE from 'three';
import './style.css';

const host = document.querySelector<HTMLDivElement>('#app');
if (!host) throw new Error('App root missing');
host.innerHTML = `<section class="hud"><h1>Living World: Origins</h1><p>Nguyên mẫu hình học 3D, chưa có NPC học RL hoặc mạng P2P.</p><p>Dùng WASD / phím mũi tên; chạm các nút trên điện thoại để khám phá.</p><button type="button" id="quality">Đổi chất lượng</button><p id="status" aria-live="polite"></p><div class="pad" aria-label="Điều khiển chạm"><button data-key="ArrowLeft" type="button">◀</button><button data-key="ArrowUp" type="button">▲</button><button data-key="ArrowDown" type="button">▼</button><button data-key="ArrowRight" type="button">▶</button></div></section><div id="canvas"></div>`;
const status = document.getElementById('status')!;
const canvasHost = document.getElementById('canvas')!;
let renderer: THREE.WebGLRenderer;
try { renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'low-power' }); }
catch { status.textContent = 'Thiết bị hoặc trình duyệt không hỗ trợ WebGL 2.'; throw new Error('WebGL unavailable'); }
canvasHost.append(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xb4d1ca);
scene.fog = new THREE.Fog(0xb4d1ca, 22, 85);
const camera = new THREE.PerspectiveCamera(65, 1, 0.1, 140);
const sunlight = new THREE.DirectionalLight(0xffefd2, 2.1); sunlight.position.set(15, 30, 16); scene.add(sunlight);
scene.add(new THREE.HemisphereLight(0xdcefff, 0x526a45, 2));
const ground = new THREE.Mesh(new THREE.PlaneGeometry(130, 130), new THREE.MeshLambertMaterial({color: 0x5a8d50})); ground.rotation.x = -Math.PI / 2; scene.add(ground);
const trunkGeo = new THREE.CylinderGeometry(.17, .35, 3, 6); const bark = new THREE.MeshLambertMaterial({ color: 0x6c4b2d });
const leavesGeo = new THREE.ConeGeometry(1.6, 4.5, 7); const leaves = new THREE.MeshLambertMaterial({ color: 0x236545 });
let seed = 12345678; const rand = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; };
for (let i=0;i<95;i++) { const x=(rand()-.5)*115, z=(rand()-.5)*115; if(Math.abs(x)<5 && Math.abs(z)<5) continue; const trunk=new THREE.Mesh(trunkGeo,bark); trunk.position.set(x,1.5,z); scene.add(trunk); const top=new THREE.Mesh(leavesGeo,leaves); top.position.set(x,4.6,z); scene.add(top); }
const stream=new THREE.Mesh(new THREE.PlaneGeometry(8,130),new THREE.MeshLambertMaterial({color:0x477fc2,transparent:true,opacity:.8,side:THREE.DoubleSide})); stream.rotation.x=-Math.PI/2;stream.position.set(19,.025,0);scene.add(stream);
const player=new THREE.Mesh(new THREE.CapsuleGeometry(.38,.85,4,8),new THREE.MeshLambertMaterial({color:0xf0c07e})); player.position.y=1.1;scene.add(player);
let high=false;
function resize(){const w=canvasHost.clientWidth,h=canvasHost.clientHeight;renderer.setPixelRatio(Math.min(devicePixelRatio,high?1.6:1));renderer.setSize(w,h,false);camera.aspect=w/Math.max(h,1);camera.updateProjectionMatrix();}
window.addEventListener('resize',resize);resize();
const keys = new Set<string>();
window.addEventListener('keydown',e=>{if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight',' '].includes(e.key)) e.preventDefault();keys.add(e.key.toLowerCase());});
window.addEventListener('keyup',e=>keys.delete(e.key.toLowerCase()));
document.querySelectorAll<HTMLButtonElement>('[data-key]').forEach(el=>{const key=el.dataset.key!.toLowerCase();el.addEventListener('pointerdown',e=>{e.preventDefault();keys.add(key);el.setPointerCapture(e.pointerId)});const release=()=>keys.delete(key);el.addEventListener('pointerup',release);el.addEventListener('pointercancel',release);el.addEventListener('lostpointercapture',release);});
document.getElementById('quality')?.addEventListener('click',()=>{high=!high;resize();status.textContent=`Chất lượng: ${high?'cao':'tiết kiệm'}`;});
let last=performance.now();
function frame(now:number){const dt=Math.min((now-last)/1000,.05);last=now;const speed=6*dt;const dx=Number(keys.has('d')||keys.has('arrowright'))-Number(keys.has('a')||keys.has('arrowleft'));const dz=Number(keys.has('s')||keys.has('arrowdown'))-Number(keys.has('w')||keys.has('arrowup'));player.position.x=THREE.MathUtils.clamp(player.position.x+dx*speed,-58,58);player.position.z=THREE.MathUtils.clamp(player.position.z+dz*speed,-58,58);camera.position.lerp(new THREE.Vector3(player.position.x+8,7,player.position.z+11),Math.min(1,dt*5));camera.lookAt(player.position);renderer.render(scene,camera);requestAnimationFrame(frame);}requestAnimationFrame(frame);
