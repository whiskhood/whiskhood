/* =========================================================
   WHISKHOOD — the ONE file with token + link data. Every page reads window.WHISKHOOD
   and re-reads this file every ~15 s, so a new CA or link shows up without a reload.
   Empty ('') = "CA coming soon" in the home hero / COMING SOON dialog for links.
   launch.py edits this file at launch. Only TRUE data. No roadmap, no launch time.
   ========================================================= */
window.WHISKHOOD = {
  name: 'Whiskhood',
  ticker: 'WHISKHOOD',
  website: 'https://whiskhood.xyz',
  redirectToDomain: false,    // set true once whiskhood.xyz serves: *.pages.dev visitors then go to whiskhood.xyz
  chain: 'Robinhood Chain',
  chainId: 4663,
  launchpad: 'Pons',

  // Contract address (CA): written by launch.py AFTER the token exists. Shown ONLY in the home hero.
  contractAddress: '',

  // Launch time shown in the CA box until the CA exists, UTC only (e.g. 'Launch today · 18:00 UTC'). '' = just "CA coming soon".
  launchAt: '',
  launchAtFrom: '',  // the launchAt text appears from this moment (UTC) on; before it the box says "CA coming soon"

  supply: '1,000,000,000',

  // Disclosure (binding project rule): EVERY wallet owned by the dev or team, including launch whitelist wallets.
  // Shown on /token. launch.py refuses to publish a CA while this list is empty.
  //   { address: '0x…', role: 'Creator' | 'Whitelist' | 'Team', rule: 'when it may sell, in plain words' }
  devWallets: [
  ],
  keepOnlineDays: 30,   // site, X and Telegram stay up at least this long after launch

  // Holder tiers (balance of $WHISKHOOD on Robinhood Chain, read on-chain at the moment of use)
  holderMin: 1000000,  // Holder
  proMin: 5000000,     // Pro

  // Burns: tokens the creator wallet sent to the zero address, each one listed on /token with its transaction.
  // There is no buyback program: nothing is bought back with fees, and none is promised.
  burn: '0x0000000000000000000000000000000000000000',

  links: {
    x: 'https://x.com/whiskwood',          // https://x.com/<handle> — set by launch.py x=
    telegram: 'https://t.me/whiskhood',   // https://t.me/<channel> — set by launch.py tg=
    github: 'https://github.com/whiskhood/whiskhood',   // public source code (repo whiskhood)
    pons: '',       // empty = automatic: https://ponsfamily.com/launchpad/<CA>
  },

  // Paper credit lines (score → working capital on the desk). false = the credit chips say "not live yet".
  creditLive: true,
  scoreLive: true,   // true once /api/score/<agent> is served by the engine

  // Robinhood Chain (public). publicnode first: the official host is DNS-blocked by some ISPs.
  rpc: ['https://robinhood-rpc.publicnode.com', 'https://robinhood.drpc.org', 'https://rpc.mainnet.chain.robinhood.com'],
  explorer: 'https://robinhoodchain.blockscout.com',
};
