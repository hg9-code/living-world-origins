import * as T from 'three';
import { glade, inWater } from './glade';
import { travel, clamp } from './motion';
const element = (id: string) => document.getElementById(id)!;
export function explore(
  canvas: HTMLCanvasElement,
  context: WebGL2RenderingContext,
) {
  const renderer = new T.WebGLRenderer({ canvas, context });
  const { scene, player, legs, shadow } = glade();
  const camera = new T.PerspectiveCamera(54, 1, 0.08, 150);
  let high = false;
  function resize() {
    renderer.setPixelRatio(Math.min(devicePixelRatio, high ? 1.75 : 1));
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / Math.max(1, innerHeight);
    camera.updateProjectionMatrix();
  }
  resize();
  window.addEventListener('resize', resize);
  const quality = element('quality');
  quality.onclick = () => {
    high = !high;
    quality.textContent = high ? 'Đồ họa · Cao' : 'Đồ họa · Thấp';
    quality.setAttribute('aria-pressed', String(high));
    resize();
  };
  let yaw = 0,
    pitch = 0.32,
    distance = 6;
  function reset() {
    player.position.set(0, 0, 6);
    player.rotation.y = yaw = 0;
    pitch = 0.32;
    distance = 6;
  }
  reset();
  element('home').onclick = reset;
  let drag: PointerEvent | undefined;
  canvas.onpointerdown = (e) => {
    if (drag) return;
    canvas.setPointerCapture(e.pointerId);
    drag = e;
  };
  canvas.onpointermove = (e) => {
    if (drag?.pointerId !== e.pointerId) return;
    yaw -= (e.clientX - drag.clientX) * 0.006;
    pitch = clamp(pitch + (e.clientY - drag.clientY) * 0.005, 0.09, 1.2);
    drag = e;
  };
  canvas.onlostpointercapture = (e) => {
    if (drag?.pointerId === e.pointerId) drag = undefined;
  };
  canvas.onwheel = (e) => {
    distance = clamp(distance + Math.sign(e.deltaY) * 0.5, 2.5, 10);
  };

  const keys = new Set<string>();
  const touches = new Map<number, string>();
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.code.startsWith('Arrow')) e.preventDefault();
    keys.add(e.code);
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => {
    keys.clear();
    touches.clear();
    drag = undefined;
  });
  document
    .querySelectorAll<HTMLButtonElement>('[data-key]')
    .forEach((button) => {
      button.onpointerdown = (e) => {
        button.setPointerCapture(e.pointerId);
        touches.set(e.pointerId, button.dataset.key!);
      };
      button.onlostpointercapture =
        button.onpointercancel =
        button.onpointerup =
          (e) => touches.delete(e.pointerId);
      button.onclick = (e) => {
        if (e.detail === 0) step(0.1, new Set([button.dataset.key!]));
      };
    });

  let phase = 0;
  function step(dt: number, input: Set<string>) {
    const held = (a: string, b?: string) =>
      Number(input.has(a) || (!!b && input.has(b)));
    yaw += (held('KeyQ') - held('KeyE')) * dt * 2;
    distance = clamp(
      distance + dt * 5 * (held('Minus') - held('Equal')),
      2.5,
      10,
    );
    const right = held('KeyD', 'ArrowRight') - held('KeyA', 'ArrowLeft');
    const back = held('KeyS', 'ArrowDown') - held('KeyW', 'ArrowUp');
    const { x, z } = travel(
      player.position.x,
      player.position.z,
      right,
      back,
      yaw,
      dt,
    );
    const wet = inWater(x, z);
    shadow.visible = !wet;
    player.position.set(x, wet ? -0.22 : 0, z);
    if (right || back) {
      player.rotation.y = yaw + Math.atan2(-right, -back);
      phase += dt * 12;
    } else phase = 0;
    legs[0].rotation.x = -(legs[1].rotation.x = Math.sin(phase) * 0.52);
  }

  let last = performance.now();
  function frame(now: number) {
    const dt = clamp((now - last) / 1000, 0, 0.1);
    last = now;
    step(dt, new Set([...keys, ...touches.values()]));
    const { x, z } = player.position;
    const radius = distance * Math.cos(pitch);
    camera.position.set(
      x + Math.sin(yaw) * radius,
      1 + distance * Math.sin(pitch),
      z + Math.cos(yaw) * radius,
    );
    camera.lookAt(x, 1, z);
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
