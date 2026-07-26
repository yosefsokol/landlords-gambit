/* Landlord's Gambit — board & card data. Pure data, no DOM. */
'use strict';

const GROUPS = {
  brown:     { color: '#8a5a3b', label: 'Dockside',    houseCost: 50 },
  lightblue: { color: '#a8d5e5', label: 'Seaside',     houseCost: 50 },
  pink:      { color: '#d63f77', label: 'Garden',      houseCost: 100 },
  orange:    { color: '#e8862e', label: 'Foundry',     houseCost: 100 },
  red:       { color: '#c92a2a', label: 'Uptown',      houseCost: 150 },
  yellow:    { color: '#e8b81a', label: 'Sunset',      houseCost: 150 },
  green:     { color: '#2b8a3e', label: 'Heights',     houseCost: 200 },
  darkblue:  { color: '#1c4587', label: 'Crown',       houseCost: 200 },
};

/* type: go | prop | rail | util | tax | chance | chest | jail | parking | gotojail
   rent arrays: [base, 1h, 2h, 3h, 4h, hotel] */
/* Space names are the real Atlantic City street names of the classic board.
   Names and short phrases are not copyrightable (37 CFR 202.1), and the play
   values are functional game mechanics. Trademark restricts commercial use
   likely to confuse buyers — this is a personal, non-commercial build with
   its own title and original artwork. If you ever distribute this publicly,
   swap the names in this one file. */
const BOARD = [
  { i: 0,  type: 'go',      name: 'GO' },
  { i: 1,  type: 'prop',    name: 'Mediterranean Avenue', group: 'brown',     price: 60,  rent: [2, 10, 30, 90, 160, 250] },
  { i: 2,  type: 'chest',   name: 'Community Chest' },
  { i: 3,  type: 'prop',    name: 'Baltic Avenue',        group: 'brown',     price: 60,  rent: [4, 20, 60, 180, 320, 450] },
  { i: 4,  type: 'tax',     name: 'Income Tax',           amount: 200 },
  { i: 5,  type: 'rail',    name: 'Reading Railroad',     price: 200 },
  { i: 6,  type: 'prop',    name: 'Oriental Avenue',      group: 'lightblue', price: 100, rent: [6, 30, 90, 270, 400, 550] },
  { i: 7,  type: 'chance',  name: 'Chance' },
  { i: 8,  type: 'prop',    name: 'Vermont Avenue',       group: 'lightblue', price: 100, rent: [6, 30, 90, 270, 400, 550] },
  { i: 9,  type: 'prop',    name: 'Connecticut Avenue',   group: 'lightblue', price: 120, rent: [8, 40, 100, 300, 450, 600] },
  { i: 10, type: 'jail',    name: 'Jail' },
  { i: 11, type: 'prop',    name: 'St. Charles Place',    group: 'pink',      price: 140, rent: [10, 50, 150, 450, 625, 750] },
  { i: 12, type: 'util',    name: 'Electric Company',     price: 150 },
  { i: 13, type: 'prop',    name: 'States Avenue',        group: 'pink',      price: 140, rent: [10, 50, 150, 450, 625, 750] },
  { i: 14, type: 'prop',    name: 'Virginia Avenue',      group: 'pink',      price: 160, rent: [12, 60, 180, 500, 700, 900] },
  { i: 15, type: 'rail',    name: 'Pennsylvania Railroad',price: 200 },
  { i: 16, type: 'prop',    name: 'St. James Place',      group: 'orange',    price: 180, rent: [14, 70, 200, 550, 750, 950] },
  { i: 17, type: 'chest',   name: 'Community Chest' },
  { i: 18, type: 'prop',    name: 'Tennessee Avenue',     group: 'orange',    price: 180, rent: [14, 70, 200, 550, 750, 950] },
  { i: 19, type: 'prop',    name: 'New York Avenue',      group: 'orange',    price: 200, rent: [16, 80, 220, 600, 800, 1000] },
  { i: 20, type: 'parking', name: 'Free Parking' },
  { i: 21, type: 'prop',    name: 'Kentucky Avenue',      group: 'red',       price: 220, rent: [18, 90, 250, 700, 875, 1050] },
  { i: 22, type: 'chance',  name: 'Chance' },
  { i: 23, type: 'prop',    name: 'Indiana Avenue',       group: 'red',       price: 220, rent: [18, 90, 250, 700, 875, 1050] },
  { i: 24, type: 'prop',    name: 'Illinois Avenue',      group: 'red',       price: 240, rent: [20, 100, 300, 750, 925, 1100] },
  { i: 25, type: 'rail',    name: 'B. & O. Railroad',     price: 200 },
  { i: 26, type: 'prop',    name: 'Atlantic Avenue',      group: 'yellow',    price: 260, rent: [22, 110, 330, 800, 975, 1150] },
  { i: 27, type: 'prop',    name: 'Ventnor Avenue',       group: 'yellow',    price: 260, rent: [22, 110, 330, 800, 975, 1150] },
  { i: 28, type: 'util',    name: 'Water Works',          price: 150 },
  { i: 29, type: 'prop',    name: 'Marvin Gardens',       group: 'yellow',    price: 280, rent: [24, 120, 360, 850, 1025, 1200] },
  { i: 30, type: 'gotojail',name: 'Go To Jail' },
  { i: 31, type: 'prop',    name: 'Pacific Avenue',       group: 'green',     price: 300, rent: [26, 130, 390, 900, 1100, 1275] },
  { i: 32, type: 'prop',    name: 'North Carolina Avenue',group: 'green',     price: 300, rent: [26, 130, 390, 900, 1100, 1275] },
  { i: 33, type: 'chest',   name: 'Community Chest' },
  { i: 34, type: 'prop',    name: 'Pennsylvania Avenue',  group: 'green',     price: 320, rent: [28, 150, 450, 1000, 1200, 1400] },
  { i: 35, type: 'rail',    name: 'Short Line',           price: 200 },
  { i: 36, type: 'chance',  name: 'Chance' },
  { i: 37, type: 'prop',    name: 'Park Place',           group: 'darkblue',  price: 350, rent: [35, 175, 500, 1100, 1300, 1500] },
  { i: 38, type: 'tax',     name: 'Luxury Tax',           amount: 100 },
  { i: 39, type: 'prop',    name: 'Boardwalk',            group: 'darkblue',  price: 400, rent: [50, 200, 600, 1400, 1700, 2000] },
];

const RAIL_RENTS = [25, 50, 100, 200]; // by number of stations owned
const MORTGAGE_INTEREST = 0.10;

/* Card actions:
   goto {space} — advance (collect GO if passed)
   gotoNearest {kind:'rail'|'util'} — advance, pay special rent (rail: 2x, util: 10x roll)
   back3, jail, goojf, money {amount}, moneyEach {amount}, repairs {house, hotel} */
const CHANCE_CARDS = [
  { text: 'Advance to GO. Collect $200.',                                        action: { kind: 'goto', space: 0 } },
  { text: 'Advance to Illinois Avenue. If you pass GO, collect $200.',           action: { kind: 'goto', space: 24 } },
  { text: 'Advance to St. Charles Place. If you pass GO, collect $200.',         action: { kind: 'goto', space: 11 } },
  { text: 'Advance to Boardwalk.',                                               action: { kind: 'goto', space: 39 } },
  { text: 'Take a ride on the Reading Railroad. If you pass GO, collect $200.',  action: { kind: 'goto', space: 5 } },
  { text: 'Advance to the nearest Railroad. Pay the owner double rent, or you may buy it.', action: { kind: 'gotoNearest', target: 'rail' } },
  { text: 'Advance to the nearest Railroad. Pay the owner double rent, or you may buy it.', action: { kind: 'gotoNearest', target: 'rail' } },
  { text: 'Advance to the nearest Utility. Pay the owner ten times your roll, or you may buy it.', action: { kind: 'gotoNearest', target: 'util' } },
  { text: 'The bank pays you a dividend of $50.',                                action: { kind: 'money', amount: 50 } },
  { text: 'Get Out of Jail Free. Keep this card until needed, or trade it.',     action: { kind: 'goojf' } },
  { text: 'Go back three spaces.',                                               action: { kind: 'back3' } },
  { text: 'Go directly to Jail. Do not pass GO. Do not collect $200.',           action: { kind: 'jail' } },
  { text: 'Make general repairs on your property: pay $25 per house, $100 per hotel.', action: { kind: 'repairs', house: 25, hotel: 100 } },
  { text: 'Speeding fine. Pay $15.',                                             action: { kind: 'money', amount: -15 } },
  { text: 'You have been elected chairman of the board. Pay each player $50.',   action: { kind: 'moneyEach', amount: -50 } },
  { text: 'Your building loan matures. Collect $150.',                           action: { kind: 'money', amount: 150 } },
];

const CHEST_CARDS = [
  { text: 'Advance to GO. Collect $200.',                                        action: { kind: 'goto', space: 0 } },
  { text: 'Bank error in your favor. Collect $200.',                             action: { kind: 'money', amount: 200 } },
  { text: "Doctor's fee. Pay $50.",                                              action: { kind: 'money', amount: -50 } },
  { text: 'From sale of stock, you get $50.',                                    action: { kind: 'money', amount: 50 } },
  { text: 'Get Out of Jail Free. Keep this card until needed, or trade it.',     action: { kind: 'goojf' } },
  { text: 'Go directly to Jail. Do not pass GO. Do not collect $200.',           action: { kind: 'jail' } },
  { text: 'Holiday fund matures. Collect $100.',                                 action: { kind: 'money', amount: 100 } },
  { text: 'Income tax refund. Collect $20.',                                     action: { kind: 'money', amount: 20 } },
  { text: 'It is your birthday. Collect $10 from every player.',                 action: { kind: 'moneyEach', amount: 10 } },
  { text: 'Life insurance matures. Collect $100.',                               action: { kind: 'money', amount: 100 } },
  { text: 'Pay hospital fees of $100.',                                          action: { kind: 'money', amount: -100 } },
  { text: 'Pay school fees of $50.',                                             action: { kind: 'money', amount: -50 } },
  { text: 'Receive $25 consultancy fee.',                                        action: { kind: 'money', amount: 25 } },
  { text: 'You are assessed for street repairs: pay $40 per house, $115 per hotel.', action: { kind: 'repairs', house: 40, hotel: 115 } },
  { text: 'You won second prize in a beauty contest. Collect $10.',              action: { kind: 'money', amount: 10 } },
  { text: 'You inherit $100.',                                                   action: { kind: 'money', amount: 100 } },
];

const TOKENS = [
  { id: 'hat',    name: 'Top Hat' },
  { id: 'car',    name: 'Roadster' },
  { id: 'ship',   name: 'Steamship' },
  { id: 'dog',    name: 'Terrier' },
  { id: 'boot',   name: 'Boot' },
  { id: 'cat',    name: 'Cat' },
  { id: 'rocket', name: 'Rocket' },
  { id: 'crown',  name: 'Crown' },
];

const DATA = { GROUPS, BOARD, RAIL_RENTS, MORTGAGE_INTEREST, CHANCE_CARDS, CHEST_CARDS, TOKENS };

if (typeof module !== 'undefined' && module.exports) module.exports = DATA;
if (typeof globalThis !== 'undefined') globalThis.LG_DATA = DATA;
