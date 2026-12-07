// Token Radar dashboard, second revision (radar-2). It reads window.RADAR
// (written beside dashboard/ by main.ts) and renders the ranked board, a
// filterable table, a per-protocol detail view with the model's own inputs
// and the protocol's farm plan, and the peer-factor table the model is
// priced from. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  const BOARD = window.RADAR;
  if (!BOARD) return;
  const boardRoot = document.getElementById('board');
  const view = { q: '', category: 'all', chain: 'all', tab: 'pre-token', sort: 'implied', dir: -1, selected: null };

  const moneyFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

  function formatMoney(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return moneyFormat.format(n);
  }

  function formatPercent(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }

  function formatAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }

  // The model in one function: the page recomputes a row from the snapshot
  // figures and checks the number board.json carries, so the page's code and
  // the board's data are visibly the same arithmetic.
  function recomputeImplied(row) {
    const growth = Math.min(120, Math.max(-60, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    const growthMult = 1 + (growth / 100) * 0.5;
    const age = row.age_days === null || row.age_days === undefined ? 365 : row.age_days;
    const maturity = 0.6 + (Math.min(Math.max(age, 0), 1095) / 1095) * 0.4;
    const extra = Math.min(Math.max((row.chains || []).length - 1, 0), 4);
    const breadth = 1 + extra * 0.05;
    return Math.max(1, Math.round(row.tvl_usd * row.peer_multiple * growthMult * maturity * breadth));
  }

  // Build one element: attrs set class, text, html, on* handlers or plain
  // attributes, and the rest of the arguments become its children.
  function makeNode(tag, attrs, ...kids) {
    const node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    kids.forEach(function (child) {
      if (child === null || child === undefined) return;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    });
    return node;
  }

  // The farm plan is the same derivation main.ts writes to board.json:
  // category, chains, TVL and age decide the action, the capital, the hold
  // and every cost and time. No name is special-cased.
  function primaryChain(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }

  function stakeCapital(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }

  function holdWindow(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }

  function planAction(p, capital, chain) {
    const c = (p.category || '').toLowerCase();
    const name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Lend $' + capital + ' of USDC on ' + name + ' on ' + chain + ' and leave the supply open.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0) return 'Add $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and leave the position open.';
    if (c.indexOf('bridge') >= 0) return 'Bridge $' + capital + ' of USDC to ' + chain + ' with ' + name + ', then use the bridged funds inside its app.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return "Stake $" + capital + " of the chain's staking asset through " + name + ' and keep the receipt token.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) return 'Post $' + capital + ' of USDC as margin on ' + name + ' and open one small hedged trade.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' and take one market position on ' + name + '.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) return 'Put $' + capital + ' into a ' + name + ' vault on ' + chain + ' and hold the vault shares.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.indexOf('rwa') >= 0) return "Mint $" + capital + " of the protocol's yield-bearing asset on " + chain + ' and hold it.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy live.';
    if (c.indexOf('option') >= 0) return 'Post $' + capital + ' of USDC as margin on ' + name + ' and open one small position.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and leave the position open.';
  }

  function renderStepText(step) {
    let s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }

  function planSteps(p) {
    const chain = primaryChain(p);
    const capital = stakeCapital(p);
    const hold = holdWindow(p.age_days);
    return [
      { text: 'Open a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline on paper.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: planAction(p, capital, chain), cost: '$' + capital + ' of capital and about $' + (capital >= 150 ? 8 : 4) + ' of gas', time: '15 minutes to set up' },
      { text: 'Do one qualifying action every week, such as a deposit, a borrow, a swap or a vote.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Keep the position open for at least ' + hold + ' days so the activity lands in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: "Before you withdraw, open the protocol's own points or rewards page from its official site and claim only from the link it publishes.", cost: 'no fee to check, and never pay anyone to claim', time: '10 minutes' },
      { text: 'Write the wallet, the dates and every transaction in a farm log, so you can repeat the position or unwind it cleanly.', cost: 'nothing but the log', time: '5 minutes' }
    ].map(renderStepText);
  }

  function loadHashState() {
    const hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    const params = new URLSearchParams(hash);
    if (params.get('q')) view.q = params.get('q');
    if (params.get('p')) view.selected = params.get('p');
    if (params.get('category')) view.category = params.get('category');
    if (params.get('chain')) view.chain = params.get('chain');
    if (params.get('tab')) view.tab = params.get('tab');
  }

  function saveHashState() {
    const params = new URLSearchParams();
    if (view.q) params.set('q', view.q);
    if (view.category !== 'all') params.set('category', view.category);
    if (view.chain !== 'all') params.set('chain', view.chain);
    if (view.tab !== 'pre-token') params.set('tab', view.tab);
    if (view.selected) params.set('p', view.selected);
    const next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function visibleRows() {
    const q = view.q.trim().toLowerCase();
    return BOARD.rows.filter(function (r) {
      if (view.category !== 'all' && r.category !== view.category) return false;
      if (view.chain !== 'all' && (r.chains || []).indexOf(view.chain) < 0) return false;
      if (!q) return true;
      const hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  function orderedRows(list) {
    const key = view.sort;
    return list.slice().sort(function (a, b) {
      let av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'peer') { av = a.peer_multiple; bv = b.peer_multiple; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -view.dir;
      if (av > bv) return view.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function topBar() {
    return makeNode('header', { class: 'top' },
      makeNode('div', { class: 'brand' }, makeNode('span', { class: 'mark' }), makeNode('span', { class: 'brand-name', text: 'Token Radar' })),
      makeNode('div', { class: 'top-meta' },
        makeNode('span', { text: 'Snapshot ' + BOARD.as_of }),
        makeNode('span', { text: 'DefiLlama protocol index' }),
        makeNode('span', { text: BOARD.model_version + ' model' })
      )
    );
  }

  function introBlock() {
    return makeNode('section', { class: 'lede' },
      makeNode('div', null,
        makeNode('h1', { text: BOARD.watchlist_size + ' watchlist protocols, ranked by implied value' }),
        makeNode('p', { text: 'Every rankable pre-token protocol in the snapshot is on the board: the ' + BOARD.watchlist_size + ' watchlist protocols at $50M TVL and above, plus ' + BOARD.early_size + ' early finds below that floor. A protocol is ranked only when it records no token and is not a wrapped, staked or bridged product of one that trades. Implied value is a model, not a promise.' })
      ),
      makeNode('div', { class: 'facts' },
        makeNode('div', { class: 'fact' }, makeNode('span', { text: 'Watchlist covered' }), makeNode('b', { text: BOARD.watchlist_size + ' / ' + BOARD.watchlist_size })),
        makeNode('div', { class: 'fact' }, makeNode('span', { text: 'Pre-token rows scored' }), makeNode('b', { text: String(BOARD.board_size) })),
        makeNode('div', { class: 'fact' }, makeNode('span', { text: 'Early rows below the floor' }), makeNode('b', { text: String(BOARD.early_size) })),
        makeNode('div', { class: 'fact' }, makeNode('span', { text: 'Live-token protocols set aside' }), makeNode('b', { text: String(BOARD.live_size) }))
      )
    );
  }

  function filterBar() {
    const categories = Array.from(new Set(BOARD.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    const chains = Array.from(new Set(BOARD.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    const search = makeNode('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: view.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { view.q = search.value; saveHashState(); paint(); });
    const catSelect = makeNode('select', { id: 'category', 'aria-label': 'Filter by category' },
      makeNode('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return makeNode('option', { value: c, text: c, selected: c === view.category ? 'selected' : null }); })
    );
    catSelect.addEventListener('change', function () { view.category = catSelect.value; saveHashState(); paint(); });
    const chainSelect = makeNode('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      makeNode('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return makeNode('option', { value: c, text: c, selected: c === view.chain ? 'selected' : null }); })
    );
    chainSelect.addEventListener('change', function () { view.chain = chainSelect.value; saveHashState(); paint(); });
    const pre = makeNode('button', { type: 'button', 'aria-pressed': view.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { view.tab = 'pre-token'; paint(); } });
    const live = makeNode('button', { type: 'button', 'aria-pressed': view.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { view.tab = 'live'; paint(); } });
    return makeNode('div', { class: 'controls' },
      makeNode('div', { class: 'field' }, makeNode('label', { for: 'q', text: 'Search' }), search),
      makeNode('div', { class: 'field' }, makeNode('label', { for: 'category', text: 'Category' }), catSelect),
      makeNode('div', { class: 'field' }, makeNode('label', { for: 'chain', text: 'Chain' }), chainSelect),
      makeNode('div', { class: 'field' }, makeNode('span', { class: 'sub', text: 'Token status' }), makeNode('div', { class: 'tabs' }, pre, live)),
      makeNode('span', { class: 'count', text: view.tab === 'pre-token' ? visibleRows().length + ' rows shown' : BOARD.live.length + ' live-token protocols' })
    );
  }

  function sortCell(key, label) {
    return makeNode('th', { scope: 'col' },
      makeNode('button', { type: 'button', onclick: function () { if (view.sort === key) view.dir = -view.dir; else { view.sort = key; view.dir = -1; } paint(); } },
        label,
        view.sort === key ? makeNode('span', { 'aria-hidden': 'true', text: view.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  function boardPanel() {
    const list = orderedRows(visibleRows());
    if (list.length === 0) {
      return makeNode('div', { class: 'panel' }, makeNode('div', { class: 'empty' },
        makeNode('h2', { text: 'No protocol matches that filter' }),
        makeNode('p', { text: 'Clear the search or pick another category to see the board again.' }),
        makeNode('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { view.q = ''; view.category = 'all'; view.chain = 'all'; saveHashState(); paint(); } })
      ));
    }
    const max = list[0].implied_value_usd || 1;
    const tbody = makeNode('tbody');
    list.forEach(function (r) {
      const growth = r.change_7d === null ? 'n/a' : formatPercent(r.change_7d);
      const growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      const nameCell = makeNode('div', { class: 'name' },
        makeNode('span', null, makeNode('b', { text: r.name }), r.watchlist ? makeNode('span', { class: 'badge', text: 'WATCHLIST' }) : null),
        makeNode('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
      );
      const tr = makeNode('tr', {
        'data-selected': view.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { showDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showDetail(r.slug); } }
      },
        makeNode('td', { class: 'num', text: String(r.rank) }),
        makeNode('td', null, nameCell),
        makeNode('td', { class: 'num', text: formatMoney(r.tvl_usd) }),
        makeNode('td', { class: 'num ' + growthClass, text: growth }),
        makeNode('td', { class: 'num', text: formatAge(r.age_days) }),
        makeNode('td', null, makeNode('div', { class: 'implied' },
          makeNode('div', { class: 'bar', 'aria-hidden': 'true' }, makeNode('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          makeNode('span', { class: 'num', text: formatMoney(r.implied_value_usd) })
        )),
        makeNode('td', null, makeNode('span', { class: 'status', text: 'no token' }))
      );
      tbody.appendChild(tr);
    });
    return makeNode('div', { class: 'panel' },
      makeNode('div', { class: 'table-wrap' },
        makeNode('table', null,
          makeNode('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.' }),
          makeNode('thead', null, makeNode('tr', null,
            sortCell('implied', 'Rank'),
            sortCell('name', 'Protocol'),
            sortCell('tvl', 'TVL'),
            sortCell('growth', '7d'),
            sortCell('age', 'Age'),
            sortCell('implied', 'Implied value'),
            makeNode('th', { scope: 'col', text: 'Token' })
          )),
          tbody
        )
      )
    );
  }

  function livePanel() {
    const tbody = makeNode('tbody');
    BOARD.live.forEach(function (r) {
      tbody.appendChild(makeNode('tr', null,
        makeNode('td', { class: 'num', text: 'live' }),
        makeNode('td', null, makeNode('div', { class: 'name' }, makeNode('b', { text: r.name }), makeNode('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        makeNode('td', { class: 'num', text: formatMoney(r.tvl_usd) }),
        makeNode('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: formatPercent(r.change_7d) }),
        makeNode('td', { class: 'num', text: formatMoney(r.mcap_usd) }),
        makeNode('td', null, makeNode('span', { class: 'status', text: 'already trades' }))
      ));
    });
    return makeNode('div', { class: 'panel' },
      makeNode('div', { class: 'table-wrap' },
        makeNode('table', null,
          makeNode('caption', { class: 'sub', text: 'Token live: these ' + BOARD.live.length + ' protocols already trade with a reported market cap, so their market cap is a fact, not a model. They are set aside from the pre-token ranking, and their market-cap-to-TVL ratios price the peer multiples below. A further ' + BOARD.unpriced_live_size + ' protocols carry a token symbol but no usable market cap in the snapshot; they are set aside from the ranking without a price.' }),
          makeNode('thead', null, makeNode('tr', null, makeNode('th', { scope: 'col', text: 'Status' }), makeNode('th', { scope: 'col', text: 'Protocol' }), makeNode('th', { scope: 'col', text: 'TVL' }), makeNode('th', { scope: 'col', text: '7d' }), makeNode('th', { scope: 'col', text: 'Market cap' }), makeNode('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function methodPanel() {
    const m = BOARD.model;
    const peers = (BOARD.peers || []).filter(function (p) { return !p.fallback; }).sort(function (a, b) { return b.peers - a.peers; }).slice(0, 10);
    const peerRows = peers.map(function (p) {
      return makeNode('tr', null,
        makeNode('td', { text: p.category }),
        makeNode('td', { class: 'num', text: String(p.peers) }),
        makeNode('td', { class: 'num', text: String(p.multiple) })
      );
    });
    return makeNode('section', { class: 'panel model' },
      makeNode('h2', { text: 'How implied value is computed' }),
      makeNode('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked.' }),
      makeNode('div', { class: 'formula' },
        'implied = round( tvl_usd x peer_multiple(category) x (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight + ') x (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' x ' + m.maturity_range + ') x (1 + 0.05 x extra chains, at most 1.20) )'
      ),
      makeNode('p', { class: 'sub', text: 'The peer multiple is the median market-cap-to-TVL ratio of the live-token protocols in the same category, computed from this snapshot; a category with fewer than three live peers uses the whole-market median of ' + BOARD.overall_peer + ', clamped to 0.05-0.80. Age is the time since the protocol was first listed, the best record of how long it has run with no token; an unlisted age uses ' + m.unknown_age_days + ' days. Wrapped, staked and bridged products are left out entirely, so a launch that already trades in another form never ranks as a launch still to come. ' + BOARD.unpriced_live_size + ' further protocols carry a token symbol but no usable market cap, so they are set aside without a price.' }),
      makeNode('h3', { text: 'Peer multiples actually used' }),
      makeNode('table', { class: 'peer-table' },
        makeNode('thead', null, makeNode('tr', null, makeNode('th', { scope: 'col', text: 'Category' }), makeNode('th', { scope: 'col', text: 'Live peers' }), makeNode('th', { scope: 'col', text: 'Multiple' }))),
        makeNode('tbody', null, peerRows)
      ),
      makeNode('p', { class: 'sub', text: 'Categories not listed here use the whole-market median of ' + BOARD.overall_peer + '.' })
    );
  }

  const detailDialog = makeNode('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  detailDialog.addEventListener('close', function () { view.selected = null; saveHashState(); });

  function showDetail(slug) {
    const row = BOARD.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    view.selected = slug;
    saveHashState();
    detailDialog.textContent = '';
    const steps = planSteps(row);
    const recomputed = recomputeImplied(row);
    detailDialog.appendChild(makeNode('div', { class: 'detail-head' },
      makeNode('div', null,
        makeNode('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + BOARD.board_size + (row.watchlist ? ' - on the watchlist' : ' - early find below the $50M floor') }),
        makeNode('h2', { id: 'detail-title', text: row.name }),
        makeNode('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      makeNode('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { detailDialog.close(); } })
    ));
    detailDialog.appendChild(makeNode('section', { class: 'detail-section' },
      makeNode('h3', { text: 'Implied value' }),
      makeNode('div', { class: 'equation' },
        makeNode('div', null, makeNode('span', { text: 'TVL' }), makeNode('b', { class: 'num', text: formatMoney(row.tvl_usd) })),
        makeNode('div', null, makeNode('span', { text: 'Peer multiple (' + (row.category || 'overall') + ')' }), makeNode('b', { class: 'num', text: String(row.peer_multiple) })),
        makeNode('div', null, makeNode('span', { text: 'Seven-day growth' }), makeNode('b', { class: 'num', text: formatPercent(row.change_7d) })),
        makeNode('div', null, makeNode('span', { text: 'Age with no token' }), makeNode('b', { class: 'num', text: formatAge(row.age_days) })),
        makeNode('div', null, makeNode('span', { text: 'Growth multiplier' }), makeNode('b', { class: 'num', text: String(row.growth_multiplier) })),
        makeNode('div', null, makeNode('span', { text: 'Maturity multiplier' }), makeNode('b', { class: 'num', text: String(row.maturity_multiplier) })),
        makeNode('div', null, makeNode('span', { text: 'Breadth multiplier' }), makeNode('b', { class: 'num', text: String(row.breadth_multiplier) })),
        makeNode('div', null, makeNode('span', { text: 'Implied value' }), makeNode('b', { class: 'num', text: formatMoney(row.implied_value_usd) }))
      ),
      makeNode('p', { class: 'sub', text: 'Model ' + BOARD.model_version + ': the same function scores every protocol. The page recomputes this row as ' + formatMoney(recomputed) + (recomputed === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' This is an estimate, not a price.' })
    ));
    detailDialog.appendChild(makeNode('section', { class: 'detail-section' },
      makeNode('h3', { text: 'Farm plan' }),
      makeNode('ol', { class: 'steps' }, steps.map(function (s) {
        const at = s.indexOf(' Cost: ');
        const action = at >= 0 ? s.slice(0, at) : s;
        const tail = at >= 0 ? s.slice(at + 1) : '';
        return makeNode('li', null, makeNode('b', { text: action }), makeNode('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof detailDialog.showModal === 'function') {
      if (!detailDialog.open) detailDialog.showModal();
    } else {
      detailDialog.setAttribute('open', '');
    }
  }

  function paint() {
    boardRoot.textContent = '';
    const shell = makeNode('div', { class: 'shell' });
    shell.appendChild(topBar());
    shell.appendChild(introBlock());
    shell.appendChild(filterBar());
    shell.appendChild(view.tab === 'pre-token' ? boardPanel() : livePanel());
    if (view.tab === 'pre-token') shell.appendChild(methodPanel());
    boardRoot.appendChild(shell);
    boardRoot.setAttribute('aria-busy', 'false');
    if (!detailDialog.isConnected) boardRoot.appendChild(detailDialog);
    if (view.selected) showDetail(view.selected);
  }

  loadHashState();
  paint();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && detailDialog.open) detailDialog.close();
  });
})();
