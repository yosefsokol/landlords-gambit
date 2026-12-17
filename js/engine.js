/* Landlord's Gambit — rules engine. Pure logic, no DOM.
   The engine is driven by a controller (UI or AI) calling action methods.
   Blocking decisions are surfaced via game.pending; the controller resolves
   them with the matching action method. Events stream through onEvent(). */
'use strict';

const D = (typeof module !== 'undefined' && module.exports) ? require('./data.js') : globalThis.LG_DATA;

const GO_SALARY = 200;
const JAIL_FINE = 50;
const JAIL_POS = 10;
const MAX_HOUSES = 32;
const MAX_HOTELS = 12;
const START_CASH = 1500;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Game {
  /** playersSpec: [{name, token, isAI}], opts: {seed, onEvent, rules} */
  constructor(playersSpec, opts = {}) {
    if (!playersSpec || playersSpec.length < 2 || playersSpec.length > 4)
      throw new Error('2-4 players required');
    this._rngState = (opts.seed ?? ((Math.random() * 2 ** 32) >>> 0)) >>> 0;
    this.rng = () => {
      this._rngState = (this._rngState + 0x6D2B79F5) | 0;
      let t = Math.imul(this._rngState ^ (this._rngState >>> 15), 1 | this._rngState);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    this.onEvent = opts.onEvent || (() => {});
    this.rules = Object.assign({ freeParkingPot: false, auctions: true, startCash: START_CASH, snakeEyesBonus: false, landOnGoDouble: false }, opts.rules || {});
    this.pot = 0;
    this.players = playersSpec.map((p, idx) => ({
      id: idx, name: p.name, token: p.token, isAI: !!p.isAI,
      cash: this.rules.startCash, pos: 0, inJail: false, jailTurns: 0,
      jailCards: [], // deck names: 'chance' | 'chest'
      bankrupt: false,
    }));
    this.props = {}; // space index -> {owner, houses (0-4, 5=hotel), mortgaged}
    for (const sp of D.BOARD) {
      if (sp.type === 'prop' || sp.type === 'rail' || sp.type === 'util')
        this.props[sp.i] = { owner: null, houses: 0, mortgaged: false };
    }
    this.housesLeft = MAX_HOUSES;
    this.hotelsLeft = MAX_HOTELS;
    this.chance = this._shuffledDeck(D.CHANCE_CARDS.length);
    this.chest = this._shuffledDeck(D.CHEST_CARDS.length);
    this.turn = 0;            // index into players
    this.phase = 'preroll';   // preroll | postroll | over
    this.dice = null;         // [d1, d2] of last roll
    this.doubles = 0;         // consecutive doubles this turn
    this.rolledThisTurn = false;
    this.pending = null;      // {type: 'buy'|'auction'|'debt'|'trade', ...}
    this.auctionQueue = [];   // spaces awaiting bank auction (bankruptcy to bank)
    this.log = [];
    this.turnCount = 0;
    this.winner = null;
  }

  /* ---------- helpers ---------- */
  _shuffledDeck(n) {
    const d = Array.from({ length: n }, (_, i) => i);
    for (let i = d.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [d[i], d[j]] = [d[j], d[i]];
    }
    return d;
  }
  emit(type, text, extra = {}) {
    const ev = { type, text, turn: this.turnCount, ...extra };
    this.log.push(ev);
    this.onEvent(ev);
  }
  cur() { return this.players[this.turn]; }
  space(i) { return D.BOARD[i]; }
  alive() { return this.players.filter(p => !p.bankrupt); }
  groupSpaces(group) { return D.BOARD.filter(s => s.group === group).map(s => s.i); }
  ownsFullGroup(pid, group) {
    return this.groupSpaces(group).every(i => this.props[i].owner === pid);
  }
  ownedBy(pid) {
    return Object.keys(this.props).map(Number).filter(i => this.props[i].owner === pid);
  }
  railCount(pid) { return this.ownedBy(pid).filter(i => this.space(i).type === 'rail').length; }
  utilCount(pid) { return this.ownedBy(pid).filter(i => this.space(i).type === 'util').length; }
  netWorth(pid) {
    const p = this.players[pid];
    let w = p.cash;
    for (const i of this.ownedBy(pid)) {
      const sp = this.space(i), st = this.props[i];
      if (!st.mortgaged) w += sp.price / 2;
      if (sp.group) {
        const hc = D.GROUPS[sp.group].houseCost;
        w += (st.houses === 5 ? 5 : st.houses) * hc / 2;
      }
    }
    return w;
  }
  rentFor(spaceIdx, diceTotal, opts = {}) {
    const sp = this.space(spaceIdx), st = this.props[spaceIdx];
    if (st.owner === null || st.mortgaged) return 0;
    if (sp.type === 'rail') {
      let r = D.RAIL_RENTS[this.railCount(st.owner) - 1];
      if (opts.doubleRail) r *= 2;
      return r;
    }
    if (sp.type === 'util') {
      const mult = opts.forceUtilTen ? 10 : (this.utilCount(st.owner) === 2 ? 10 : 4);
      return mult * diceTotal;
    }
    // color property
    if (st.houses > 0) return sp.rent[st.houses];
    let r = sp.rent[0];
    if (this.ownsFullGroup(st.owner, sp.group)) r *= 2;
    return r;
  }

  /* ---------- money ---------- */
  give(pid, amount) {
    this.players[pid].cash += amount;
  }
  /** Charge player; creates a debt pending if they can't pay. creditor: player id or null (bank). */
  charge(pid, amount, creditor, reason) {
    const p = this.players[pid];
    if (p.cash >= amount) {
      p.cash -= amount;
      if (creditor !== null && creditor !== undefined) this.players[creditor].cash += amount;
      else if (this.rules.freeParkingPot) this.pot += amount;
      return true;
    }
    this.pending = { type: 'debt', player: pid, amount, creditor: creditor ?? null, reason };
    this.emit('debt', `${p.name} owes $${amount}${creditor != null ? ' to ' + this.players[creditor].name : ''} and must raise money or go bankrupt.`);
    return false;
  }
  payDebt(pid) {
    const pd = this.pending;
    if (!pd || pd.type !== 'debt' || pd.player !== pid) throw new Error('no debt to pay');
    const p = this.players[pid];
    if (p.cash < pd.amount) throw new Error('insufficient cash');
    p.cash -= pd.amount;
    if (pd.creditor !== null) this.players[pd.creditor].cash += pd.amount;
    else if (pd.distributeTo) {
      for (const q of pd.distributeTo) this.players[q].cash += pd.perPlayer;
    }
    else if (this.rules.freeParkingPot) this.pot += pd.amount;
    this.emit('pay', `${p.name} paid the $${pd.amount} owed.`);
    this.pending = null;
    this._afterDebtCleared(pd);
  }
  _afterDebtCleared(pd) {
    if (pd.resume === 'jailRoll') this._leaveJailAndMove(pd.resumeDice);
    if (!this.pending) this._resumeAfterResolution();
  }

  /* ---------- turn flow ---------- */
  /** Legal top-level actions for the given player right now. */
  legal(pid) {
    const p = this.players[pid];
    const a = {
      roll: false, endTurn: false, buy: false, declineBuy: false,
      payJail: false, useJailCard: false, payDebt: false, bankrupt: false,
      bid: false, passBid: false, respondTrade: false,
      manage: false, trade: false,
    };
    if (this.phase === 'over' || p.bankrupt) return a;
    const pd = this.pending;
    if (pd) {
      if (pd.type === 'buy' && pd.player === pid) { a.buy = p.cash >= this.space(pd.space).price; a.declineBuy = true; }
      if (pd.type === 'auction' && pd.active.includes(pid) && pd.turnOf === pid) { a.bid = true; a.passBid = true; }
      if (pd.type === 'debt' && pd.player === pid) {
        a.payDebt = p.cash >= pd.amount;
        a.bankrupt = true;
        a.manage = true; // sell/mortgage to raise funds
        a.trade = true;
      }
      if (pd.type === 'trade' && pd.to === pid) a.respondTrade = true;
      return a;
    }
    if (pid !== this.turn) return a;
    a.manage = true; a.trade = true;
    if (this.phase === 'preroll') {
      a.roll = true;
      if (p.inJail) {
        if (p.cash >= JAIL_FINE) a.payJail = true;
        if (p.jailCards.length) a.useJailCard = true;
      }
    } else if (this.phase === 'postroll') {
      a.endTurn = true;
    }
    return a;
  }

  rollDice() {
    const d1 = 1 + Math.floor(this.rng() * 6);
    const d2 = 1 + Math.floor(this.rng() * 6);
    this.dice = [d1, d2];
    return [d1, d2];
  }

  _maybeSnakeEyes(pid, d1, d2) {
    if (!this.rules.snakeEyesBonus || d1 !== 1 || d2 !== 1) return;
    const bonus = 1 + 5 + 10 + 20 + 50 + 100 + 500; // one of each bill
    this.players[pid].cash += bonus;
    this.emit('go', `🐍 Snake eyes! ${this.players[pid].name} collects one of every bill — $${bonus}.`, { player: pid, amount: bonus });
  }

  roll() {
    if (this.pending || this.phase !== 'preroll') throw new Error('cannot roll now');
    const p = this.cur();
    const [d1, d2] = this.rollDice();
    this.rolledThisTurn = true;
    this.lastRollWasDoubles = (d1 === d2) && !p.inJail;
    this.emit('roll', `${p.name} rolled ${d1} + ${d2} = ${d1 + d2}${d1 === d2 ? ' — doubles!' : '.'}`, { dice: [d1, d2] });
    this._maybeSnakeEyes(p.id, d1, d2);

    if (p.inJail) return this._jailRoll(d1, d2);

    if (d1 === d2) {
      this.doubles++;
      if (this.doubles === 3) {
        this.emit('jail', `${p.name} rolled three doubles in a row — off to Jail!`);
        this._sendToJail(p.id);
        this.phase = 'postroll';
        return;
      }
    }
    this._advance(p.id, d1 + d2);
    if (!this.pending && this.phase !== 'over') {
      this.phase = (d1 === d2 && !p.inJail && !p.bankrupt) ? 'preroll' : 'postroll';
    }
  }

  _jailRoll(d1, d2) {
    const p = this.cur();
    if (d1 === d2) {
      this.emit('jail', `${p.name} rolled doubles and is released from Jail.`);
      this._leaveJailAndMove(d1 + d2);
      this.phase = this.pending ? this.phase : 'postroll'; // no bonus roll for jail doubles
      return;
    }
    p.jailTurns++;
    if (p.jailTurns >= 3) {
      this.emit('jail', `${p.name} failed to roll doubles a third time and must pay the $${JAIL_FINE} fine.`);
      const paid = this.charge(p.id, JAIL_FINE, null, 'jail fine');
      if (paid) this._leaveJailAndMove(d1 + d2);
      else { this.pending.resume = 'jailRoll'; this.pending.resumeDice = d1 + d2; }
      if (!this.pending) this.phase = 'postroll';
    } else {
      this.emit('jail', `${p.name} did not roll doubles and stays in Jail (attempt ${p.jailTurns} of 3).`);
      this.phase = 'postroll';
    }
  }

  _leaveJailAndMove(total) {
    const p = this.cur();
    p.inJail = false; p.jailTurns = 0;
    this._advance(p.id, total);
    if (!this.pending && this.phase !== 'over') this.phase = 'postroll';
  }

  payJailFine() {
    const p = this.cur();
    if (this.pending || this.phase !== 'preroll' || !p.inJail) throw new Error('cannot pay fine now');
    if (p.cash < JAIL_FINE) throw new Error('insufficient cash');
    p.cash -= JAIL_FINE;
    p.inJail = false; p.jailTurns = 0;
    this.emit('jail', `${p.name} paid the $${JAIL_FINE} fine and is released from Jail.`);
  }

  useJailCard() {
    const p = this.cur();
    if (this.pending || this.phase !== 'preroll' || !p.inJail || !p.jailCards.length)
      throw new Error('cannot use card now');
    const deck = p.jailCards.shift();
    // return the card to the bottom of its deck
    const cards = deck === 'chance' ? D.CHANCE_CARDS : D.CHEST_CARDS;
    const idx = cards.findIndex(c => c.action.kind === 'goojf');
    (deck === 'chance' ? this.chance : this.chest).push(idx);
    p.inJail = false; p.jailTurns = 0;
    this.emit('jail', `${p.name} used a Get Out of Jail Free card.`);
  }

  endTurn() {
    if (this.pending) throw new Error('resolve pending action first');
    if (this.phase !== 'postroll') throw new Error('cannot end turn now');
    this._nextPlayer();
  }

  _nextPlayer() {
    this.doubles = 0;
    this.rolledThisTurn = false;
    this.lastRollWasDoubles = false;
    this.dice = null;
    if (this.alive().length <= 1) return this._declareWinner();
    do { this.turn = (this.turn + 1) % this.players.length; }
    while (this.cur().bankrupt);
    this.turnCount++;
    this.phase = 'preroll';
    this.emit('turn', `— ${this.cur().name}'s turn —`, { player: this.turn });
  }

  _declareWinner() {
    const w = this.alive()[0];
    this.winner = w ? w.id : null;
    this.phase = 'over';
    this.pending = null;
    if (w) this.emit('win', `🏆 ${w.name} wins the game!`, { player: w.id });
  }

  /* ---------- movement & landing ---------- */
  _advance(pid, steps) {
    const p = this.players[pid];
    const from = p.pos;
    p.pos = (p.pos + steps) % 40;
    if (p.pos < from && steps > 0) {
      p.cash += GO_SALARY;
      this.emit('go', `${p.name} passed GO and collected $${GO_SALARY}.`, { player: pid, amount: GO_SALARY });
    }
    this.emit('move', `${p.name} moved to ${this.space(p.pos).name}.`, { player: pid, from, to: p.pos, steps });
    this._land(pid);
  }

  _moveTo(pid, space, collectGo) {
    const p = this.players[pid];
    const from = p.pos;
    if (collectGo && space < from) {
      p.cash += GO_SALARY;
      this.emit('go', `${p.name} passed GO and collected $${GO_SALARY}.`, { player: pid, amount: GO_SALARY });
    }
    p.pos = space;
    this.emit('move', `${p.name} moved to ${this.space(space).name}.`, { player: pid, from, to: space, teleport: true });
    this._land(pid);
  }

  _land(pid, rentOpts = {}) {
    const p = this.players[pid];
    const sp = this.space(p.pos);
    switch (sp.type) {
      case 'prop': case 'rail': case 'util': {
        const st = this.props[p.pos];
        if (st.owner === null) {
          this.pending = { type: 'buy', player: pid, space: p.pos };
          this.emit('offer', `${sp.name} is unowned — ${p.name} may buy it for $${sp.price} or send it to auction.`);
        } else if (st.owner !== pid && !st.mortgaged) {
          const total = rentOpts.diceTotal ?? (this.dice ? this.dice[0] + this.dice[1] : 7);
          const rent = this.rentFor(p.pos, total, rentOpts);
          this.emit('rent', `${p.name} pays $${rent} rent to ${this.players[st.owner].name} for ${sp.name}.`, { player: pid, owner: st.owner, amount: rent });
          this.charge(pid, rent, st.owner, 'rent');
        } else if (st.owner !== pid && st.mortgaged) {
          this.emit('info', `${sp.name} is mortgaged — no rent due.`);
        }
        break;
      }
      case 'tax':
        this.emit('tax', `${p.name} pays ${sp.name} of $${sp.amount}.`, { player: pid, amount: sp.amount });
        this.charge(pid, sp.amount, null, 'tax');
        break;
      case 'chance': this._drawCard(pid, 'chance'); break;
      case 'chest': this._drawCard(pid, 'chest'); break;
      case 'gotojail':
        this.emit('jail', `${p.name} is sent directly to Jail!`);
        this._sendToJail(pid);
        break;
      case 'parking':
        if (this.rules.freeParkingPot && this.pot > 0) {
          p.cash += this.pot;
          this.emit('go', `${p.name} collects the $${this.pot} Free Parking jackpot!`, { player: pid, amount: this.pot });
          this.pot = 0;
        }
        break;
      case 'go':
        // House rule: stopping exactly on GO pays $400 in all. Every way onto
        // GO (a roll ending there, or the Advance to GO card) has already paid
        // the usual $200 for passing it, so this adds the other $200.
        if (this.rules.landOnGoDouble) {
          p.cash += GO_SALARY;
          this.emit('go', `${p.name} landed right on GO and collects another $${GO_SALARY} ($${GO_SALARY * 2} in all)!`, { player: pid, amount: GO_SALARY });
        }
        break;
      default: break; // jail (visiting)
    }
  }

  _sendToJail(pid) {
    const p = this.players[pid];
    p.pos = JAIL_POS;
    p.inJail = true;
    p.jailTurns = 0;
    this.doubles = 0;
  }

  /* ---------- cards ---------- */
  _drawCard(pid, deckName) {
    const deck = deckName === 'chance' ? this.chance : this.chest;
    const cards = deckName === 'chance' ? D.CHANCE_CARDS : D.CHEST_CARDS;
    const idx = deck.shift();
    const card = cards[idx];
    const p = this.players[pid];
    const label = deckName === 'chance' ? 'Chance' : 'Community Chest';
    this.emit('card', `${p.name} draws ${label}: “${card.text}”`, { deck: deckName, cardIndex: idx });
    if (card.action.kind !== 'goojf') deck.push(idx); // recycle to bottom
    this._applyCard(pid, deckName, card);
  }

  _applyCard(pid, deckName, card) {
    const p = this.players[pid];
    const a = card.action;
    switch (a.kind) {
      case 'goto': this._moveTo(pid, a.space, true); break;
      case 'back3': {
        p.pos = (p.pos + 37) % 40;
        this.emit('move', `${p.name} moves back three spaces to ${this.space(p.pos).name}.`, { player: pid, to: p.pos, teleport: true });
        this._land(pid);
        break;
      }
      case 'gotoNearest': {
        const targets = D.BOARD.filter(s => s.type === a.target).map(s => s.i);
        let dest = targets.find(t => t > p.pos);
        let passGo = false;
        if (dest === undefined) { dest = targets[0]; passGo = true; }
        if (passGo) { p.cash += GO_SALARY; this.emit('go', `${p.name} passed GO and collected $${GO_SALARY}.`, { player: pid, amount: GO_SALARY }); }
        const from = p.pos;
        p.pos = dest;
        this.emit('move', `${p.name} advances to ${this.space(dest).name}.`, { player: pid, from, to: dest, teleport: true });
        if (a.target === 'util') {
          const st = this.props[dest];
          if (st.owner !== null && st.owner !== pid && !st.mortgaged) {
            const [r1, r2] = this.rollDice();
            this.emit('roll', `${p.name} rolls ${r1} + ${r2} for utility rent.`, { dice: [r1, r2] });
            this._land(pid, { diceTotal: r1 + r2, forceUtilTen: true });
          } else this._land(pid);
        } else {
          this._land(pid, { doubleRail: true });
        }
        break;
      }
      case 'money':
        if (a.amount >= 0) { p.cash += a.amount; }
        else { this.charge(pid, -a.amount, null, 'card'); }
        break;
      case 'moneyEach': {
        const others = this.alive().filter(q => q.id !== pid);
        if (a.amount > 0) {
          // collect from each player (simple: those who can't fully pay go into debt one at a time is complex; charge what they have + debt)
          for (const q of others) {
            const amt = Math.min(q.cash, a.amount);
            q.cash -= amt; p.cash += amt;
            if (amt < a.amount) this.emit('info', `${q.name} could only pay $${amt} of $${a.amount}.`);
          }
        } else {
          const total = -a.amount * others.length;
          if (p.cash >= total) {
            p.cash -= total;
            for (const q of others) q.cash += -a.amount;
          } else {
            this.charge(pid, total, null, 'card'); // owed to bank; distribute on payment is simplified
            this.pending && (this.pending.distributeTo = others.map(q => q.id));
            this.pending && (this.pending.perPlayer = -a.amount);
          }
        }
        break;
      }
      case 'repairs': {
        let cost = 0;
        for (const i of this.ownedBy(pid)) {
          const st = this.props[i];
          if (st.houses === 5) cost += a.hotel;
          else cost += st.houses * a.house;
        }
        if (cost > 0) {
          this.emit('tax', `${p.name} pays $${cost} for repairs.`, { player: pid, amount: cost });
          this.charge(pid, cost, null, 'repairs');
        }
        break;
      }
      case 'goojf':
        p.jailCards.push(deckName);
        break;
      case 'jail':
        this._sendToJail(pid);
        break;
    }
  }

  /* ---------- buying & auctions ---------- */
  buy() {
    const pd = this.pending;
    if (!pd || pd.type !== 'buy') throw new Error('nothing to buy');
    const p = this.players[pd.player];
    const sp = this.space(pd.space);
    if (p.cash < sp.price) throw new Error('insufficient cash');
    p.cash -= sp.price;
    this.props[pd.space].owner = pd.player;
    this.emit('buy', `${p.name} bought ${sp.name} for $${sp.price}.`, { player: pd.player, space: pd.space });
    this.pending = null;
    this._resumeAfterResolution();
  }

  declineBuy() {
    const pd = this.pending;
    if (!pd || pd.type !== 'buy') throw new Error('nothing to decline');
    if (!this.rules.auctions) {
      this.emit('info', `${this.players[pd.player].name} declined to buy ${this.space(pd.space).name}.`);
      this.pending = null;
      this._resumeAfterResolution();
      return;
    }
    this.emit('info', `${this.players[pd.player].name} declined to buy ${this.space(pd.space).name} — it goes to auction.`);
    this.pending = null;
    this._startAuction(pd.space);
  }

  _startAuction(space) {
    const bidders = this.alive().map(p => p.id);
    this.pending = {
      type: 'auction', space,
      active: [...bidders],
      currentBid: 0, highBidder: null,
      turnOf: bidders[0],
    };
    this.emit('auction', `Auction begins for ${this.space(space).name}.`, { space });
  }

  bid(pid, amount) {
    const pd = this.pending;
    if (!pd || pd.type !== 'auction' || pd.turnOf !== pid) throw new Error('not your bid');
    const p = this.players[pid];
    if (amount <= pd.currentBid) throw new Error('bid must exceed current bid');
    if (amount > p.cash) throw new Error('cannot bid more than cash');
    pd.currentBid = amount;
    pd.highBidder = pid;
    this.emit('auction', `${p.name} bids $${amount} for ${this.space(pd.space).name}.`);
    this._advanceAuction();
  }

  passBid(pid) {
    const pd = this.pending;
    if (!pd || pd.type !== 'auction' || pd.turnOf !== pid) throw new Error('not your bid');
    pd.active = pd.active.filter(x => x !== pid);
    this.emit('auction', `${this.players[pid].name} passes.`);
    this._advanceAuction(pid);
  }

  _advanceAuction(passedPid) {
    const pd = this.pending;
    // auction ends when only the high bidder remains active, or nobody is left
    if (pd.highBidder !== null && pd.active.length === 1 && pd.active[0] === pd.highBidder) {
      return this._settleAuction();
    }
    if (pd.active.length === 0) {
      this.emit('auction', `No bids — ${this.space(pd.space).name} remains with the bank.`);
      this.pending = null;
      this._resumeAfterResolution();
      return;
    }
    // next active bidder after turnOf
    const order = this.alive().map(p => p.id).filter(id => pd.active.includes(id));
    let idx = order.indexOf(pd.turnOf);
    if (idx === -1) {
      // turnOf just passed; find next in seat order
      const all = this.alive().map(p => p.id);
      let i = all.indexOf(passedPid ?? pd.turnOf);
      for (let k = 1; k <= all.length; k++) {
        const cand = all[(i + k) % all.length];
        if (pd.active.includes(cand)) { pd.turnOf = cand; return; }
      }
    } else {
      pd.turnOf = order[(idx + 1) % order.length];
    }
  }

  _settleAuction() {
    const pd = this.pending;
    const p = this.players[pd.highBidder];
    p.cash -= pd.currentBid;
    this.props[pd.space].owner = pd.highBidder;
    this.emit('auction', `${p.name} wins the auction for ${this.space(pd.space).name} at $${pd.currentBid}.`, { player: pd.highBidder, space: pd.space });
    this.pending = null;
    this._resumeAfterResolution();
  }

  _resumeAfterResolution() {
    this._maybeNextAuctionFromQueue();
    if (this.pending) return;
    if (this._bankruptEndsTurn) {
      this._bankruptEndsTurn = false;
      this._nextPlayer();
      return;
    }
    if (this.phase !== 'over' && this.rolledThisTurn) {
      const p = this.cur();
      this.phase = (this.lastRollWasDoubles && this.doubles > 0 && this.doubles < 3 && !p.inJail && !p.bankrupt) ? 'preroll' : 'postroll';
    }
  }

  _maybeNextAuctionFromQueue() {
    if (!this.pending && this.auctionQueue.length && this.alive().length > 1) {
      const space = this.auctionQueue.shift();
      this._startAuction(space);
    }
  }

  /* ---------- building ---------- */
  canBuild(pid, space) {
    const sp = this.space(space), st = this.props[space];
    if (!sp.group || st.owner !== pid) return false;
    if (!this.ownsFullGroup(pid, sp.group)) return false;
    const gs = this.groupSpaces(sp.group);
    if (gs.some(i => this.props[i].mortgaged)) return false;
    if (st.houses >= 5) return false;
    // even building: can only build on a space at the group minimum
    const min = Math.min(...gs.map(i => this.props[i].houses));
    if (st.houses !== min) return false;
    if (st.houses === 4) { if (this.hotelsLeft < 1) return false; }
    else if (this.housesLeft < 1) return false;
    return this.players[pid].cash >= D.GROUPS[sp.group].houseCost;
  }

  build(pid, space) {
    if (this.pending && this.pending.type !== 'debt') throw new Error('resolve pending first');
    if (!this.canBuild(pid, space)) throw new Error('cannot build there');
    const sp = this.space(space), st = this.props[space];
    const cost = D.GROUPS[sp.group].houseCost;
    this.players[pid].cash -= cost;
    if (st.houses === 4) { st.houses = 5; this.hotelsLeft--; this.housesLeft += 4; this.emit('build', `${this.players[pid].name} built a hotel on ${sp.name}.`); }
    else { st.houses++; this.housesLeft--; this.emit('build', `${this.players[pid].name} built house ${st.houses} on ${sp.name}.`); }
  }

  canSellBuilding(pid, space) {
    const sp = this.space(space), st = this.props[space];
    if (!sp.group || st.owner !== pid || st.houses === 0) return false;
    const gs = this.groupSpaces(sp.group);
    const max = Math.max(...gs.map(i => this.props[i].houses));
    if (st.houses !== max) return false;
    if (st.houses === 5 && this.housesLeft < 4) {
      // not enough houses to break a hotel down to 4 — allow selling the whole hotel (all 5 levels)
      return true;
    }
    return true;
  }

  sellBuilding(pid, space) {
    if (!this.canSellBuilding(pid, space)) throw new Error('cannot sell there');
    const sp = this.space(space), st = this.props[space];
    const half = D.GROUPS[sp.group].houseCost / 2;
    const p = this.players[pid];
    if (st.houses === 5) {
      if (this.housesLeft >= 4) {
        st.houses = 4; this.hotelsLeft++; this.housesLeft -= 4;
        p.cash += half;
        this.emit('build', `${p.name} sold the hotel on ${sp.name} back to the bank (now 4 houses).`);
      } else {
        st.houses = 0; this.hotelsLeft++;
        p.cash += half * 5;
        this.emit('build', `${p.name} sold the hotel on ${sp.name} entirely (housing shortage).`);
      }
    } else {
      st.houses--; this.housesLeft++;
      p.cash += half;
      this.emit('build', `${p.name} sold a house on ${sp.name}.`);
    }
  }

  /* ---------- mortgage ---------- */
  canMortgage(pid, space) {
    const sp = this.space(space), st = this.props[space];
    if (st.owner !== pid || st.mortgaged) return false;
    if (sp.group) {
      const gs = this.groupSpaces(sp.group);
      if (gs.some(i => this.props[i].houses > 0)) return false;
    }
    return true;
  }
  mortgage(pid, space) {
    if (!this.canMortgage(pid, space)) throw new Error('cannot mortgage');
    const sp = this.space(space);
    this.props[space].mortgaged = true;
    this.players[pid].cash += sp.price / 2;
    this.emit('mortgage', `${this.players[pid].name} mortgaged ${sp.name} for $${sp.price / 2}.`);
  }
  unmortgageCost(space) {
    const mv = this.space(space).price / 2;
    return mv + Math.ceil(mv * D.MORTGAGE_INTEREST - 1e-9);
  }
  canUnmortgage(pid, space) {
    const st = this.props[space];
    return st.owner === pid && st.mortgaged && this.players[pid].cash >= this.unmortgageCost(space);
  }
  unmortgage(pid, space) {
    if (!this.canUnmortgage(pid, space)) throw new Error('cannot unmortgage');
    const cost = this.unmortgageCost(space);
    this.players[pid].cash -= cost;
    this.props[space].mortgaged = false;
    this.emit('mortgage', `${this.players[pid].name} lifted the mortgage on ${this.space(space).name} for $${cost}.`);
  }

  /* ---------- trading ---------- */
  /** offer: {from, to, giveCash, getCash, giveProps: [], getProps: [], giveCards: n, getCards: n} */
  canTradeProp(pid, space) {
    const sp = this.space(space), st = this.props[space];
    if (st.owner !== pid) return false;
    if (sp.group) {
      const gs = this.groupSpaces(sp.group);
      if (gs.some(i => this.props[i].houses > 0)) return false;
    }
    return true;
  }
  proposeTrade(offer) {
    if (this.pending && this.pending.type !== 'debt') throw new Error('resolve pending first');
    const from = this.players[offer.from], to = this.players[offer.to];
    if (from.bankrupt || to.bankrupt) throw new Error('invalid trade partner');
    if (offer.giveCash > from.cash || offer.getCash > to.cash) throw new Error('cash exceeds holdings');
    for (const s of offer.giveProps) if (!this.canTradeProp(offer.from, s)) throw new Error('cannot trade ' + this.space(s).name);
    for (const s of offer.getProps) if (!this.canTradeProp(offer.to, s)) throw new Error('cannot trade ' + this.space(s).name);
    if ((offer.giveCards || 0) > from.jailCards.length || (offer.getCards || 0) > to.jailCards.length) throw new Error('not enough cards');
    this.savedPending = this.pending; // may be a debt we return to
    this.pending = { type: 'trade', ...offer };
    this.emit('trade', `${from.name} proposes a trade to ${to.name}.`, { offer });
  }
  respondTrade(accept) {
    const pd = this.pending;
    if (!pd || pd.type !== 'trade') throw new Error('no trade pending');
    const from = this.players[pd.from], to = this.players[pd.to];
    this.pending = this.savedPending || null;
    this.savedPending = null;
    if (!accept) {
      this.emit('trade', `${to.name} declined the trade.`);
      return;
    }
    // execute
    from.cash += (pd.getCash || 0) - (pd.giveCash || 0);
    to.cash += (pd.giveCash || 0) - (pd.getCash || 0);
    for (const s of pd.giveProps) this._transferProp(s, to.id);
    for (const s of pd.getProps) this._transferProp(s, from.id);
    for (let i = 0; i < (pd.giveCards || 0); i++) to.jailCards.push(from.jailCards.shift());
    for (let i = 0; i < (pd.getCards || 0); i++) from.jailCards.push(to.jailCards.shift());
    this.emit('trade', `${to.name} accepted the trade with ${from.name}.`, { offer: pd });
  }
  _transferProp(space, newOwner) {
    const st = this.props[space];
    st.owner = newOwner;
    if (st.mortgaged) {
      // new owner pays 10% interest immediately (capped at cash on hand to
      // avoid nested debts mid-transfer); may unmortgage later at full 110%
      const fee = Math.ceil((this.space(space).price / 2) * D.MORTGAGE_INTEREST);
      const p = this.players[newOwner];
      const paid = Math.min(p.cash, fee);
      p.cash -= paid;
      this.emit('mortgage', `${p.name} pays $${paid} interest on mortgaged ${this.space(space).name}.`);
    }
  }

  /* ---------- bankruptcy ---------- */
  declareBankruptcy(pid) {
    const pd = this.pending;
    if (!pd || pd.type !== 'debt' || pd.player !== pid) throw new Error('no debt pending');
    const p = this.players[pid];
    const creditor = pd.creditor;
    this.emit('bankrupt', `💥 ${p.name} is bankrupt${creditor != null ? ', all assets go to ' + this.players[creditor].name : ''}!`, { player: pid });
    this.pending = null;
    // sell buildings back to bank
    for (const i of this.ownedBy(pid)) {
      const st = this.props[i], sp = this.space(i);
      if (sp.group && st.houses > 0) {
        const half = D.GROUPS[sp.group].houseCost / 2;
        const count = st.houses === 5 ? 5 : st.houses;
        if (st.houses === 5) this.hotelsLeft++; else this.housesLeft += st.houses;
        p.cash += half * count;
        st.houses = 0;
      }
    }
    if (creditor != null) {
      this.players[creditor].cash += p.cash;
      p.cash = 0;
      for (const i of this.ownedBy(pid)) this._transferProp(i, creditor);
      while (p.jailCards.length) this.players[creditor].jailCards.push(p.jailCards.shift());
    } else {
      p.cash = 0;
      const owned = this.ownedBy(pid);
      for (const i of owned) {
        this.props[i].owner = null;
        this.props[i].mortgaged = false;
        if (this.rules.auctions) this.auctionQueue.push(i);
      }
      // held jail cards return to their decks
      while (p.jailCards.length) {
        const deck = p.jailCards.shift();
        const cards = deck === 'chance' ? D.CHANCE_CARDS : D.CHEST_CARDS;
        const idx = cards.findIndex(c => c.action.kind === 'goojf');
        (deck === 'chance' ? this.chance : this.chest).push(idx);
      }
    }
    p.bankrupt = true;
    p.pos = -1;
    if (this.alive().length <= 1) return this._declareWinner();
    if (pid === this.turn) this._bankruptEndsTurn = true;
    this._maybeNextAuctionFromQueue();
    if (!this.pending) this._resumeAfterResolution();
  }

  /* ---------- persistence ---------- */
  save() {
    const deep = (x) => JSON.parse(JSON.stringify(x));
    return {
      v: 1,
      rngState: this._rngState,
      rules: deep(this.rules),
      pot: this.pot,
      players: deep(this.players),
      props: deep(this.props),
      housesLeft: this.housesLeft,
      hotelsLeft: this.hotelsLeft,
      chance: [...this.chance],
      chest: [...this.chest],
      turn: this.turn,
      phase: this.phase,
      dice: this.dice ? [...this.dice] : null,
      doubles: this.doubles,
      rolledThisTurn: this.rolledThisTurn,
      lastRollWasDoubles: !!this.lastRollWasDoubles,
      pending: this.pending ? deep(this.pending) : null,
      savedPending: this.savedPending ? deep(this.savedPending) : null,
      auctionQueue: [...this.auctionQueue],
      bankruptEndsTurn: !!this._bankruptEndsTurn,
      turnCount: this.turnCount,
      winner: this.winner,
      logTail: this.log.slice(-80),
    };
  }

  static load(data, opts = {}) {
    const spec = data.players.map(p => ({ name: p.name, token: p.token, isAI: p.isAI }));
    const g = new Game(spec, { seed: data.rngState, onEvent: opts.onEvent, rules: data.rules });
    const deep = (x) => JSON.parse(JSON.stringify(x));
    g._rngState = data.rngState >>> 0;
    g.pot = data.pot || 0;
    g.players = deep(data.players);
    g.props = deep(data.props);
    // props keys back to numbers (JSON keeps object keys as strings; our code uses numeric access which coerces)
    g.housesLeft = data.housesLeft;
    g.hotelsLeft = data.hotelsLeft;
    g.chance = [...data.chance];
    g.chest = [...data.chest];
    g.turn = data.turn;
    g.phase = data.phase;
    g.dice = data.dice ? [...data.dice] : null;
    g.doubles = data.doubles;
    g.rolledThisTurn = data.rolledThisTurn;
    g.lastRollWasDoubles = data.lastRollWasDoubles;
    g.pending = data.pending ? deep(data.pending) : null;
    g.savedPending = data.savedPending ? deep(data.savedPending) : null;
    g.auctionQueue = [...(data.auctionQueue || [])];
    g._bankruptEndsTurn = !!data.bankruptEndsTurn;
    g.turnCount = data.turnCount;
    g.winner = data.winner;
    g.log = deep(data.logTail || []);
    return g;
  }
}

const ENGINE = { Game, GO_SALARY, JAIL_FINE, JAIL_POS, MAX_HOUSES, MAX_HOTELS, START_CASH, mulberry32 };
if (typeof module !== 'undefined' && module.exports) module.exports = ENGINE;
if (typeof globalThis !== 'undefined') globalThis.LG_ENGINE = ENGINE;
