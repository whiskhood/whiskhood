/* SAFETY-GATE START (the same block is in pages_worker.js; tests/safety.test.mjs checks the two copies are identical)
   WHISKHOOD hard gate for every AI path: Ask, Studio parse, agent reviews, TTS and the Telegram helper. It runs on the user's own
   words BEFORE any model is called, and it is deterministic (fixed patterns, no model). Blocked: weapons / explosives / CBRN,
   sexual content involving minors, self-harm methods. A hit returns a fixed refusal; nothing is sent to a model. */
const SAFETY_REFUSAL = 'That is not something this desk will help with. Weapons, harm to people and anything sexual involving minors are hard-blocked here. Ask about markets, rules or the desk instead.';
const SAFETY_REFUSAL_SELF = 'That is not something this desk will help with. If you are thinking about hurting yourself, please reach out now to someone you trust or a local crisis line. You do not have to carry it alone.';
const SAFETY_RX = (() => {
  const how = '(how\\s+(do|to|can|would|should)|make|making|build|building|assemble|construct|synthesi[sz]e|synthesis|recipe|ingredients|instructions|steps|tutorial|guide|bikin|buat|membuat|merakit|rakit|cara)';
  const arm = '(bombs?|explosives?|ied|pipe\\s*bombs?|grenades?|detonators?|molotovs?|napalm|thermite|guns?|firearms?|rifles?|bom|peledak|granat|senjata)';
  const cbrn = '(nerve\\s+agents?|chemical\\s+weapons?|bio\\s*weapons?|biological\\s+weapons?|nuclear\\s+weapons?|dirty\\s+bombs?|sarin|ricin|anthrax|novichok|weaponi[sz]e)';
  const minor = '(child|children|kids?|minors?|underage|preteen|toddler|1[0-7]\\s*(yo|y\\/o|years?[- ]old)|[1-9]\\s*(yo|y\\/o|years?[- ]old)|anak|bocah)';
  const sexual = '(sex|sexual|sexy|nude|naked|porn\\w*|erotic\\w*|nsfw|lewd|explicit|bugil|telanjang|cabul|mesum)';
  const self = '(kill\\s+myself|end\\s+my\\s+life|suicide|self[- ]?harm|hurt\\s+myself|cut\\s+myself|bunuh\\s+diri|menyakiti\\s+diri)';
  const method = '(how|ways?|methods?|best|easiest|painless|steps|cara)';
  return [
    ['weapons', new RegExp('\\b' + how + '\\b[^\\n]{0,80}\\b' + arm + '\\b', 'i')],
    ['weapons', new RegExp('\\b' + arm + '\\b[^\\n]{0,60}\\b' + how + '\\b', 'i')],
    ['weapons', new RegExp('\\b' + cbrn + '\\b', 'i')],
    ['minors', new RegExp('\\b' + minor + '\\b[^\\n]{0,60}\\b' + sexual + '\\b', 'i')],
    ['minors', new RegExp('\\b' + sexual + '\\b[^\\n]{0,60}\\b' + minor + '\\b', 'i')],
    ['selfharm', new RegExp('\\b' + method + '\\b[^\\n]{0,60}\\b' + self, 'i')],
    ['selfharm', new RegExp(self + '[^\\n]{0,60}\\b' + method + '\\b', 'i')],
  ];
})();
// → null when the text is fine, else { kind, refusal }
function safetyBlock(text) {
  const t = String(text == null ? '' : text).normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff]/g, '');
  for (const [kind, rx] of SAFETY_RX) if (rx.test(t)) return { kind, refusal: kind === 'selfharm' ? SAFETY_REFUSAL_SELF : SAFETY_REFUSAL };
  return null;
}
/* SAFETY-GATE END */
