/* Landlord's Gambit — computer opponent. Pure logic, no DOM.
   decide(game, pid) performs exactly ONE engine action (or a small atomic
   batch like several builds) and returns a description string, or null when
   the AI has nothing to do. The driver (UI loop or test) calls it repeatedly. */
'use strict';

const AID = (typeof module !== 'undefined' && module.exports) ? require('./data.js') : globalThis.LG_DATA;

/* ---------- valuation helpers ---------- */

function groupSpaces(group) {
  return AID.BOARD.filter(s => s.group === group).map(s => s.i);
}

/** How much this property is worth to this AI right now. */
function propValue(g, pid, space) {
  const sp = g.space(space);
  let v = sp.price;
  if (sp.type === 'rail') {
    v = sp.price * (1 + 0.35 * g.railCount(pid)); // stations compound
  } else if (sp.type === 'util') {
    v = sp.price * (g.utilCount(pid) === 1 ? 1.4 : 0.9);
  } else if (sp.group) {
    // value of ACQUIRING this space for pid (regardless of current owner)
    const gs = groupSpaces(sp.group);
    const rest = gs.filter(i => i !== space);
    const mineOther = rest.filter(i => g.props[i].owner === pid).length;
    const hostile = rest.filter(i => g.props[i].owner !== null && g.props[i].owner !== pid);
    const hostileOwners = new Set(hostile.map(i => g.props[i].owner));
    if (mineOther === gs.length - 1) v = sp.price * 2.4;                 // completes my set
    else if (gs.length === 3 && mineOther === 1) v = sp.price * 1.8;     // second of three
    else if (hostile.length === gs.length - 1 && hostileOwners.size === 1) v = sp.price * 1.45; // blocks a monopoly
    else v = sp.price * 1.15;
  }
  return Math.round(v);
}

/** Cash the AI wants to keep in reserve (rough danger estimate). */
function reserve(g, pid) {
  let maxThreat = 0;
  for (const i of Object.keys(g.props).map(Number)) {
    const st = g.props[i];
    if (st.owner === null || st.owner === pid || st.mortgaged) continue;
    maxThreat = Math.max(maxThreat, g.rentFor(i, 7));
  }
  return Math.min(400, Math.max(75, Math.round(maxThreat * 0.75)));
}

function raiseCash(g, pid, target) {
  const p = g.players[pid];
  let acted = false;
  // 1) sell buildings (highest-rent groups last): sell from cheapest groups first
  const owned = () => g.ownedBy(pid);
  let progress = true;
  while (p.cash < target && progress) {
    progress = false;
    const sellable = owned().filter(i => g.canSellBuilding(pid, i))
      .sort((a, b) => g.space(a).price - g.space(b).price);
    if (sellable.length) { g.sellBuilding(pid, sellable[0]); acted = true; progress = true; }
  }
  // 2) mortgage: singles and utilities first, full-set members last
  const mortgageOrder = owned().filter(i => g.canMortgage(pid, i)).sort((a, b) => {
    const rank = (i) => {
      const sp = g.space(i);
      if (sp.type === 'util') return 0;
      if (sp.type === 'rail') return 2;
      if (sp.group && g.ownsFullGroup(pid, sp.group)) return 3;
      return 1;
    };
    return rank(a) - rank(b) || g.space(a).price - g.space(b).price;
  });
  for (const i of mortgageOrder) {
    if (p.cash >= target) break;
    g.mortgage(pid, i);
    acted = true;
  }
  return acted;
}

/* ---------- trade generation & evaluation ---------- */

/** Value of a full offer to `pid` (positive = good for them). */
function evalTradeFor(g, pid, offer) {
  const receiving = pid === offer.to;
  const getProps = receiving ? offer.giveProps : offer.getProps;
  const loseProps = receiving ? offer.getProps : offer.giveProps;
  const getCash = receiving ? offer.giveCash : offer.getCash;
  const loseCash = receiving ? offer.getCash : offer.giveCash;
  const getCards = receiving ? (offer.giveCards || 0) : (offer.getCards || 0);
  const loseCards = receiving ? (offer.getCards || 0) : (offer.giveCards || 0);
  let v = getCash - loseCash + (getCards - loseCards) * 40;
  for (const s of getProps) v += propValue(g, pid, s) * (g.props[s].mortgaged ? 0.45 : 1);
  for (const s of loseProps) {
    // losing a property costs its value to me, plus extra if it completes THEIR set
    const other = receiving ? offer.from : offer.to;
    let cost = propValue(g, pid, s);
    const sp = g.space(s);
    if (sp.group) {
      const gs = groupSpaces(sp.group);
      const theirs = gs.filter(i => g.props[i].owner === other || i === s).length;
      if (theirs === gs.length) cost = Math.max(cost, sp.price * 1.55);
    }
    v -= cost;
  }
  return v;
}

/** Groups where pid owns all but one, and that one is owned by someone else. */
function almostSets(g, pid) {
  const out = [];
  for (const grp of Object.keys(AID.GROUPS)) {
    const gs = groupSpaces(grp);
    const mine = gs.filter(i => g.props[i].owner === pid);
    const missing = gs.filter(i => g.props[i].owner !== null && g.props[i].owner !== pid);
    if (mine.length === gs.length - 1 && missing.length === 1) {
      const target = missing[0];
      const owner = g.props[target].owner;
      if (!g.players[owner].bankrupt && g.canTradeProp(owner, target)) out.push({ grp, target, owner });
    }
  }
  return out;
}

/* Declined offers are remembered so the computer does not repeat the same
   proposal every turn. Cash amounts are left out of the key on purpose: a
   slightly sweeter version of a refused deal is still the same deal. */
const DECLINE_MEMORY_TURNS = 25;
function tradeKey(offer) {
  return `${offer.from}-${offer.to}-${offer.getProps.join(',')}-${offer.giveProps.join(',')}`;
}
function noteDeclined(g, offer) {
  g._declinedTrades = g._declinedTrades || new Map();
  g._declinedTrades.set(tradeKey(offer), g.turnCount);
}
function recentlyDeclined(g, offer) {
  const at = g._declinedTrades && g._declinedTrades.get(tradeKey(offer));
  return at !== undefined && g.turnCount - at < DECLINE_MEMORY_TURNS;
}

/** Try to construct a useful offer: set-completing swap, cash purchase,
    or assembly purchase (2nd piece of a three-group). */
function proposeSetTrade(g, pid) {
  const p = g.players[pid];

  // 1) mutual swap: I complete my set, they complete theirs
  for (const { target, owner } of almostSets(g, pid)) {
    const sp = g.space(target);
    for (const their of almostSets(g, owner)) {
      if (g.props[their.target] && g.props[their.target].owner === pid && g.canTradeProp(pid, their.target)) {
        const mineSp = g.space(their.target);
        const diff = sp.price - mineSp.price;
        const offer = {
          from: pid, to: owner,
          giveCash: Math.max(0, diff > 0 ? Math.min(diff, Math.max(0, p.cash - reserve(g, pid))) : 0),
          getCash: Math.max(0, diff < 0 ? Math.min(-diff, g.players[owner].cash) : 0),
          giveProps: [their.target], getProps: [target], giveCards: 0, getCards: 0,
        };
        if (recentlyDeclined(g, offer)) continue;
        if (evalTradeFor(g, pid, offer) > 0) return offer;
      }
    }
  }

  // 2) cash purchases, best value-per-dollar first
  const targets = Object.keys(g.props).map(Number).filter(i => {
    const st = g.props[i];
    return st.owner !== null && st.owner !== pid && g.space(i).group &&
      !g.players[st.owner].bankrupt && g.canTradeProp(st.owner, i);
  }).map(i => ({ i, val: propValue(g, pid, i), price: g.space(i).price }))
    .filter(t => t.val >= t.price * 1.7)
    .sort((a, b) => b.val / b.price - a.val / a.price);
  for (const t of targets) {
    const maxSpend = p.cash - reserve(g, pid);
    const bid = Math.min(Math.round(t.val * 0.85), maxSpend);
    if (bid < t.price * 1.35) continue;
    const offer = { from: pid, to: g.props[t.i].owner, giveCash: bid, getCash: 0, giveProps: [], getProps: [t.i], giveCards: 0, getCards: 0 };
    if (recentlyDeclined(g, offer)) continue;
    if (evalTradeFor(g, pid, offer) > 0) return offer;
  }
  return null;
}

/* ---------- the decision function ---------- */

/** Perform one AI action for player pid. Returns a short string or null. */
function decide(g, pid) {
  const p = g.players[pid];
  if (p.bankrupt || g.phase === 'over') return null;
  const legal = g.legal(pid);
  const pd = g.pending;

  /* --- respond to pending decisions --- */
  if (pd) {
    if (pd.type === 'buy' && pd.player === pid) {
      const sp = g.space(pd.space);
      const keep = reserve(g, pid);
      if (p.cash - sp.price >= Math.min(keep, 150) && propValue(g, pid, pd.space) >= sp.price) {
        g.buy(); return 'buy';
      }
      g.declineBuy(); return 'declineBuy';
    }
    if (pd.type === 'auction' && pd.turnOf === pid) {
      const cap = Math.min(p.cash - Math.round(reserve(g, pid) / 2), propValue(g, pid, pd.space));
      const next = pd.currentBid + Math.max(1, Math.min(25, Math.round(cap * 0.05)));
      if (next <= cap && pd.highBidder !== pid) { g.bid(pid, next); return 'bid'; }
      g.passBid(pid); return 'passBid';
    }
    if (pd.type === 'debt' && pd.player === pid) {
      if (p.cash >= pd.amount) { g.payDebt(pid); return 'payDebt'; }
      raiseCash(g, pid, pd.amount);
      if (p.cash >= pd.amount) { g.payDebt(pid); return 'payDebt'; }
      g.declareBankruptcy(pid); return 'bankrupt';
    }
    if (pd.type === 'trade' && pd.to === pid) {
      const val = evalTradeFor(g, pid, pd);
      if (val > 0) { g.respondTrade(true); return 'respondTrade'; }
      // near-miss offers get a counter: same goods, but demand enough extra cash
      const proposer = g.players[pd.from];
      const extra = Math.ceil(-val) + 25;
      const counter = {
        from: pid, to: pd.from,
        giveCash: pd.getCash || 0, getCash: (pd.giveCash || 0) + extra,
        giveProps: [...pd.getProps], getProps: [...pd.giveProps],
        giveCards: pd.getCards || 0, getCards: pd.giveCards || 0,
        _counter: true,
      };
      const counterViable = !pd._counter && extra <= 400 &&
        counter.getCash <= proposer.cash &&
        evalTradeFor(g, pid, counter) > 0;
      noteDeclined(g, pd);
      g.respondTrade(false);
      if (counterViable && (!g.pending || g.pending.type === 'debt')) {
        try { g.proposeTrade(counter); return 'counterTrade'; } catch (e) { /* fall through */ }
      }
      return 'respondTrade';
    }
    return null;
  }

  if (pid !== g.turn) return null;

  /* --- own turn, no pending --- */
  if (g.phase === 'preroll') {
    if (p.inJail) {
      // stay in jail late game (opponents have developments), leave early game
      const developedThreat = Object.keys(g.props).map(Number).some(i => {
        const st = g.props[i];
        return st.owner !== null && st.owner !== pid && st.houses >= 3;
      });
      if (!developedThreat) {
        if (p.jailCards.length) { g.useJailCard(); return 'useJailCard'; }
        if (p.cash >= 50 + reserve(g, pid) / 2) { g.payJailFine(); return 'payJailFine'; }
      }
      g.roll(); return 'roll';
    }
    // pre-roll management: unmortgage set members, build, occasionally trade
    const acted = manage(g, pid);
    if (acted) return acted;
    if (!g._aiTradedThisTurn && g.turnCount > 8) {
      const offer = proposeSetTrade(g, pid);
      if (offer) {
        g._aiTradedThisTurn = true;
        g.proposeTrade(offer);
        return 'proposeTrade';
      }
    }
    g._aiTradedThisTurn = false;
    g.roll(); return 'roll';
  }

  if (g.phase === 'postroll') {
    const acted = manage(g, pid);
    if (acted) return acted;
    g.endTurn(); return 'endTurn';
  }
  return null;
}

/** One management action if worthwhile: build, unmortgage. Returns name or null. */
function manage(g, pid) {
  const p = g.players[pid];
  const keep = reserve(g, pid);
  // build on full sets, most expensive group first, up to 3 houses quickly then on
  const buildable = g.ownedBy(pid).filter(i => g.canBuild(pid, i))
    .sort((a, b) => g.space(b).price - g.space(a).price);
  for (const i of buildable) {
    const cost = AID.GROUPS[g.space(i).group].houseCost;
    if (p.cash - cost >= keep) { g.build(pid, i); return 'build'; }
  }
  // unmortgage members of full sets first, then railroads
  const unmort = g.ownedBy(pid).filter(i => g.canUnmortgage(pid, i)).sort((a, b) => {
    const rank = (i) => {
      const sp = g.space(i);
      if (sp.group && g.ownsFullGroup(pid, sp.group)) return 0;
      if (sp.type === 'rail') return 1;
      return 2;
    };
    return rank(a) - rank(b);
  });
  for (const i of unmort) {
    const cost = g.unmortgageCost(i);
    const sp = g.space(i);
    const worthIt = (sp.group && g.ownsFullGroup(pid, sp.group)) || sp.type === 'rail' || g.turnCount > 20;
    if (worthIt && p.cash - cost >= keep + 100) { g.unmortgage(pid, i); return 'unmortgage'; }
  }
  return null;
}

const AI = { decide, propValue, evalTradeFor, reserve, raiseCash, proposeSetTrade, noteDeclined };
if (typeof module !== 'undefined' && module.exports) module.exports = AI;
if (typeof globalThis !== 'undefined') globalThis.LG_AI = AI;
