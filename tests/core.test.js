import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  CURRENCIES,
  convertAmount,
  computeExpenseShares,
  computeTripBalances,
  computeSettlements,
  buildBalanceChartSVG,
  formatWhatsAppSummary,
  generateTripSummaryPDF
} from '../core.js';

describe('SplitTrip — Multi-Currency Conversion', () => {
  it('supports all 9 required currencies and converts accurately', () => {
    const required = ['EUR', 'USD', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD', 'MAD', 'THB'];
    for (const code of required) {
      assert.ok(CURRENCIES[code], `Currency ${code} should be supported`);
    }
    assert.equal(convertAmount(108, 'USD', 'EUR'), 100);
    assert.equal(convertAmount(100, 'EUR', 'MAD'), 1080);
    assert.equal(convertAmount(50, 'GBP', 'GBP'), 50);
  });
});

describe('SplitTrip — 4 Split Modes & Cent Conservation', () => {
  const members = [
    { id: 'a', name: 'Alice' },
    { id: 'b', name: 'Bob' },
    { id: 'c', name: 'Chloé' }
  ];

  it('splits €10 equally among 3 people with exact cent conservation', () => {
    const res = computeExpenseShares({ amount: 10, currency: 'EUR', splitMode: 'equal' }, members, 'EUR');
    const sum = Object.values(res.shares).reduce((acc, v) => acc + v, 0);
    assert.equal(Math.round(sum * 100), 1000);
    assert.equal(res.shares.a, 3.34);
    assert.equal(res.shares.b, 3.33);
    assert.equal(res.shares.c, 3.33);
  });

  it('supports exact, percentage, and weighted shares split modes', () => {
    const exact = computeExpenseShares({
      amount: 100,
      currency: 'EUR',
      splitMode: 'exact',
      splits: { a: 50, b: 30, c: 20 }
    }, members, 'EUR');
    assert.deepEqual(exact.shares, { a: 50, b: 30, c: 20 });

    const pct = computeExpenseShares({
      amount: 200,
      currency: 'EUR',
      splitMode: 'percentage',
      splits: { a: 50, b: 25, c: 25 }
    }, members, 'EUR');
    assert.deepEqual(pct.shares, { a: 100, b: 50, c: 50 });

    const weighted = computeExpenseShares({
      amount: 120,
      currency: 'EUR',
      splitMode: 'shares',
      splits: { a: 2, b: 1, c: 1 }
    }, members, 'EUR');
    assert.deepEqual(weighted.shares, { a: 60, b: 30, c: 30 });
  });
});

describe('SplitTrip — Exact Minimum-Cash-Flow Debt Simplification Solver', () => {
  it('finds provably minimal transfers using zero-sum subset decomposition', () => {
    // Classic counterexample where naive greedy makes 4 transfers,
    // while exact zero-sum partitioning finds 3 transfers!
    // Group 1: {-5, -3, +8} (2 transfers)
    // Group 2: {-6, +6} -> wait let's use 5 people with NO 2-person cancelling pair:
    // Group A: {-7, -3, +10} (sums to 0 -> 2 transfers)
    // Group B: {-5, -4, +9} (sums to 0 -> 2 transfers)
    // Total 6 people -> optimal is 6 - 2 = 4 transfers (naive greedy matching +10 with -7 leaves +3,
    // matching +9 with -5 leaves +4, etc. — let's pick one where greedy fails:
    // Debtors: -8, -7, -6, -4 (sum -25); Creditors: +15, +10 (sum +25)? Only 2 creditors.
    // Better: {-6, -4, +10} and {-5, -3, +8} -> +10 & -6 & -4 = 0, +8 & -5 & -3 = 0 -> 4 transfers!
    // Naive greedy pairs largest creditor (+10) with largest debtor (-6) -> +4 left;
    // then +8 with -5 -> +3 left; +4 with -4 -> 0; +3 with -3 -> 0 (also 4).
    // Now try: {-7, -2, +9} and {-6, -5, +11} -> Greedy pairs +11 with -7 (+4), +9 with -6 (+3), +4 with -5 (-1)... = 5 transfers!
    // Exact solver finds the 2 disjoint zero-sum subsets => ONLY 4 transfers!
    const balances = [
      { id: 'd1', name: 'D1', net: -7 },
      { id: 'd2', name: 'D2', net: -6 },
      { id: 'd3', name: 'D3', net: -5 },
      { id: 'd4', name: 'D4', net: -2 },
      { id: 'c1', name: 'C1', net: 11 },
      { id: 'c2', name: 'C2', net: 9 }
    ];

    const transfers = computeSettlements(balances);
    assert.equal(transfers.length, 4, 'Exact solver must find 4 transfers instead of greedy 5');

    // Verify every single balance zeroes out cleanly after applying transfers
    const netAfter = Object.fromEntries(balances.map((b) => [b.id, Math.round(b.net * 100)]));
    for (const tr of transfers) {
      netAfter[tr.fromId] += tr.amountCents;
      netAfter[tr.toId] -= tr.amountCents;
    }
    for (const val of Object.values(netAfter)) {
      assert.equal(val, 0);
    }
  });

  it('computes conserved net balances across multi-currency trip expenses', () => {
    const trip = {
      name: 'London Weekend',
      baseCurrency: 'EUR',
      members: [
        { id: 'm1', name: 'Alice' },
        { id: 'm2', name: 'Bob' },
        { id: 'm3', name: 'Charlie' }
      ],
      expenses: [
        { id: 'e1', title: 'Hotel', amount: 255, currency: 'GBP', paidBy: 'm1', splitMode: 'equal', participants: ['m1', 'm2', 'm3'] },
        { id: 'e2', title: 'Pub', amount: 108, currency: 'USD', paidBy: 'm2', splitMode: 'equal', participants: ['m1', 'm2', 'm3'] }
      ]
    };

    const stats = computeTripBalances(trip);
    assert.equal(stats.totalSpent, 400); // 255/0.85 = 300 EUR + 108/1.08 = 100 EUR
    const sumNet = stats.perMember.reduce((acc, m) => acc + m.netCents, 0);
    assert.equal(sumNet, 0);

    const settlements = computeSettlements(stats.perMember);
    assert.equal(settlements.length, 2);
  });
});

describe('SplitTrip — SVG Chart, WhatsApp Summary & Pure-JS PDF-1.4 Exporter', () => {
  const sampleTrip = {
    name: 'Week-end Lisbonne',
    baseCurrency: 'EUR',
    members: [
      { id: 'm1', name: 'Camille' },
      { id: 'm2', name: 'Lucas' }
    ],
    expenses: [
      { id: 'e1', title: 'Airbnb', amount: 200, currency: 'EUR', paidBy: 'm1', splitMode: 'equal', participants: ['m1', 'm2'], date: '2026-12-31' }
    ]
  };

  it('renders a valid diverging balance SVG chart and WhatsApp summary', () => {
    const stats = computeTripBalances(sampleTrip);
    const svg = buildBalanceChartSVG(stats.perMember, 'EUR', 'fr');
    assert.match(svg, /^<svg /);
    assert.match(svg, /Camille/);
    assert.match(svg, /Lucas/);

    const waFr = formatWhatsAppSummary(sampleTrip, 'fr');
    assert.match(waFr, /Week-end Lisbonne/);
    assert.match(waFr, /Lucas.*Camille/);

    const waEn = formatWhatsAppSummary(sampleTrip, 'en');
    assert.match(waEn, /Simplified transfers/);
  });

  it('generates a spec-compliant PDF-1.4 binary with xref table and Euro encoding', () => {
    const pdf = generateTripSummaryPDF(sampleTrip, { lang: 'fr', watermark: false });
    assert.ok(pdf.bytes instanceof Uint8Array);
    assert.ok(pdf.byteLength > 900);
    assert.ok(pdf.base64.length > 500);
    assert.equal(pdf.filename, 'SplitTrip_Week-end_Lisbonne.pdf');

    const ascii = Buffer.from(pdf.bytes).toString('latin1');
    assert.ok(ascii.startsWith('%PDF-1.4\n'), 'PDF must start with %PDF-1.4');
    assert.match(ascii, /xref\n0 7\n/);
    assert.ok(ascii.trimEnd().endsWith('%%EOF'), 'PDF must end with %%EOF');
    assert.match(ascii, /\\200/, 'Euro sign must be WinAnsi octal-encoded as \\200');
  });
});
