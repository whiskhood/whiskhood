/* WHISKHOOD: the mascot cat on the home page (ES module, used by home.js).
   Every [data-mascot] floats gently, leans toward the pointer while it is on screen, and the hero cat's eyes glow and blink now and then.
   Reduced motion: the cats sit still. No WebGL, no canvas: plain images, so it costs almost nothing. */
export function initMascots(H) {
  const els = H.$$('[data-mascot]');
  if (!els.length) return;
  if (H.REDUCE) { els.forEach((el) => el.classList.add('is-still')); return; }
  let mx = 0, my = 0, tx = 0, ty = 0, raf = 0, last = 0;
  const on = new Set();
  const io = new IntersectionObserver((es) => { es.forEach((e) => (e.isIntersecting ? on.add(e.target) : on.delete(e.target))); kick(); }, { rootMargin: '80px' });
  els.forEach((el, i) => { el.style.setProperty('--ph', String(i * 1.7)); io.observe(el); });
  addEventListener('pointermove', (e) => { tx = e.clientX / innerWidth * 2 - 1; ty = e.clientY / innerHeight * 2 - 1; kick(); }, { passive: true });
  function frame(now) {
    raf = 0;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60; last = now;
    const k = 1 - Math.exp(-dt * 3.5);
    mx += (tx - mx) * k; my += (ty - my) * k;
    const t = now / 1000;
    on.forEach((el) => {
      const ph = +el.style.getPropertyValue('--ph') || 0;
      const fy = Math.sin(t * 1.1 + ph) * 7, rz = Math.sin(t * 0.7 + ph) * 1.2;
      el.style.transform = `translate3d(${(mx * 10).toFixed(2)}px, ${(fy + my * 6).toFixed(2)}px, 0) rotate(${(rz + mx * 2.2).toFixed(2)}deg)`;
    });
    if (on.size) raf = requestAnimationFrame(frame);
  }
  function kick() { if (!raf && on.size) { last = 0; raf = requestAnimationFrame(frame); } }
  // the hero cat blinks: its eye glows dim for a beat every few seconds
  const hero = H.$('.mascot--hero [data-mascot]');
  if (hero) {
    const blink = () => { hero.classList.add('is-blink'); setTimeout(() => hero.classList.remove('is-blink'), 180); setTimeout(blink, 3800 + Math.random() * 4200); };
    setTimeout(blink, 2600);
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') kick(); });
}
