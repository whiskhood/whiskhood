/* WHISKHOOD: the token page extras (ES module; an inline script would be blocked by the CSP).
   1. Our wallets: renders config.js devWallets ({ address, role, rule }) into [data-wallets], each linked to the explorer.
   The hero art is the mascot cat with its coin (a plain image). */
const D = document;
function wallets() {
  const c = window.WHISKHOOD || {}, u = D.querySelector('[data-wallets]'), w = c.devWallets || [];
  if (!u || !w.length) return;
  u.textContent = '';
  for (const x of w) {
    const li = D.createElement('li'), b = D.createElement('b'), a = D.createElement('a'), p = D.createElement('span');
    b.textContent = x.role || 'Wallet'; a.textContent = x.address; a.href = (c.explorer || '') + '/address/' + x.address; a.target = '_blank'; a.rel = 'noopener noreferrer';
    p.textContent = x.rule || '';
    li.append(b, a, p); u.append(li);
  }
}
if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', wallets); else wallets();
