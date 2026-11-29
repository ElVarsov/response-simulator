// Builds fixtures/recorded-run.json: a stored run used when no API key is set.
// Reactions and responses are written in the same schema the live agents return; the numbers are produced
// by the real world model (applyEffects + seeded surprises), so the recorded run obeys the same rules.
// Run: node fixtures/build-fixture.js
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildVireonCase } from '../lib/vireon.js';
import { initialState, derived, applyEffects, drawSurprises, formatValue } from '../lib/engine.js';

const CS = buildVireonCase();
const MOVES = CS.presets;

const SEED = 7;
const Q = ['Q1 2027', 'Q2 2027', 'Q3 2027'];
const R = (actor, act, why, evidence, effects = [], likelihood = 'med') => ({ actor, act, why, evidence, effects: effects.map(([v, d]) => ({ var: v, delta: d })), likelihood });
const O = (id, label, effects = []) => ({ id, label, effects: effects.map(([v, d]) => ({ var: v, delta: d })) });

const SCRIPT = {
  sea_as_proposed: [
    { reactions: [
      R('prot_customers', 'Accept delivery at list price, since prices are held. Ask for the same protection in writing on any 2027 follow-on order.', 'Holding list prices means Vireon pays the tariff; they lose nothing by waiting.', ['O1', 'O2'], [], 'high'),
      R('harbor_ridge', 'Moves sales effort to lines it can grow. Asks Vireon for co-marketing money for the US.', 'Its 3% rebate needs US volume growth, and the spearhead budget goes elsewhere.', ['C3', 'H1', 'I7'], [['us_sales_index', -5]], 'high'),
      R('tallgrass', 'Targets Vireon water-utility accounts with 8-week lead times.', 'Its second plant gives it a lead-time edge while Brno runs short.', ['P4', 'B1'], [['us_sales_index', -4]]),
      R('sales_director', 'Spends much of Q1 with Harbor Ridge and scoping a US sales office. Jakarta and Ho Chi Minh City hiring starts late.', '60% of the 2027 bonus and a one-off entry bonus depend on the US, none on Southeast Asia.', ['I1', 'I2', 'S1'], [['sea_sales_index', -5]], 'high'),
      R('sea_team', 'Singapore sellers ask why North America pays 1.5x. New Jakarta and Ho Chi Minh City roles are slow to fill.', 'Flat quotas, no accelerator, and no commission for new hires for six months.', ['I3', 'I4', 'I5'], [['sea_sales_index', -4]], 'high'),
      R('sea_customers', 'Utilities using the new application engineering support order first pilot units at par price.', 'Local engineering help and par pricing with 0-5% tariffs.', ['M1', 'T3', 'M5'], [['sea_sales_index', 9]]),
      R('brno', 'Runs overtime to keep the 11 US orders on schedule.', 'Two fitters left in November; hours are below the 400 a week the orders need.', ['B1', 'B2', 'O3'], [['brno_hours_us', 10]], 'high'),
      R('finance', 'Accepts 18% margin on the open orders but releases the EUR 6M in tranches tied to SEA bookings.', 'Protect cash while US margin is down 13 points.', ['O1', 'O4'], []),
    ], response: {
      options: [O('a', 'Keep course; review SEA progress in Q2'), O('b', 'Ask HR to rewrite SEA commission rules now'), O('c', 'Add a 10% surcharge to new US separator orders', [['us_sep_surcharge_pct', 10]])],
      pick: 'a', why: 'The incentive plan can only change at the start of a fiscal year, so (b) is blocked until 2028. The team wants Q2 numbers before touching US prices.', evidence: ['I8', 'O1'],
      blind_spot: 'The people who must execute the SEA plan are paid to chase the US for the whole of 2027.',
    } },
    { reactions: [
      R('sales_director', 'Proposes moving EUR 1M of the SEA budget into a US sales office pilot "to keep options open".', 'The US entry bonus pays three months of salary for opening a US office in 2027.', ['I2', 'I1', 'S1'], [['sea_sales_index', -4], ['us_sales_index', 3]], 'high'),
      R('regional_sales', 'Sellers chase North America deals at 1.5x and discount to close them.', 'The accelerator applies only to North America.', ['I3'], [['us_sales_index', 4], ['us_lost_on_price_pct', -3]], 'high'),
      R('sea_team', 'A senior Singapore seller resigns. Two Jakarta hires are still in their no-commission period.', 'Better pay elsewhere for the same work.', ['I4', 'I5', 'X2'], [['sea_sales_index', -6]]),
      R('sea_rival', 'Matches Vireon at par and bundles service from its Ho Chi Minh City centre.', 'Defends its home market against a newly funded entrant.', ['P5', 'M5'], [['sea_sales_index', -4]]),
      R('sea_customers', 'Pilot units convert to orders. Buyers ask for local service guarantees before larger orders.', 'Growth of 8-11% a year needs capacity; service is the deciding factor.', ['M1', 'P5'], [['sea_sales_index', 7]]),
      R('us_service_customers', 'Two more customers ask for a discount at renewal; one lets its contract lapse.', 'Three peers lapsed after asking for discounts in Q3 2026.', ['R1', 'R2'], [['us_renewal_pct', -4]], 'high'),
      R('services', 'Asks to discount renewals; the frozen 27-person field team cannot add visits.', 'Renewals are below the 90% tripwire.', ['R1', 'X2', 'D1'], [['us_renewal_pct', 2]]),
    ], response: {
      options: [O('a', 'Hold the SEA plan; refuse the US office pilot'), O('b', 'Move EUR 1M from SEA to a US office pilot', [['us_sales_index', 3], ['sea_sales_index', -4]]), O('c', 'Offer 5% renewal discounts in the US', [['us_renewal_pct', 4]])],
      pick: 'b', why: 'US share is sliding and the CCO and sales director argue a small US hedge is cheap.', evidence: ['M4', 'H1'],
      blind_spot: 'Nobody decided to split the budget; the incentive plan decided it, one quarter at a time.',
    } },
    { reactions: [
      R('harbor_ridge', 'Objects to a Vireon-owned US office and warns it will give priority to other suppliers.', 'A direct office threatens its 23% commission.', ['C3', 'I2'], [['us_sales_index', -6]], 'high'),
      R('tallgrass', 'Wins two Harbor Ridge accounts on lead time.', 'Lead time is the third most common US loss reason.', ['P3', 'P4'], [['us_sales_index', -4]]),
      R('sea_customers', 'Repeat orders continue but more slowly; service response time is the main complaint.', 'Service network got EUR 1M less than planned.', ['S1', 'P5'], [['sea_sales_index', 3]]),
      R('finance', 'Flags SEA behind plan and US margin still at 18%; proposes cutting trade-fair spend.', 'Two half-funded markets instead of one funded one.', ['O1', 'S2'], [['sea_sales_index', -2]]),
      R('sales_director', 'Reports US office "progress" while SEA headcount is behind plan.', 'Bonus weighting is unchanged.', ['I1', 'I2'], []),
    ], response: {
      options: [O('a', 'Recommit to SEA and rewrite incentives at the December review'), O('b', 'Formally split the budget 50/50'), O('c', 'Pause new spending until Q4')],
      pick: 'a', why: 'The December review is the only window to change incentives before 2028.', evidence: ['I8', 'I1', 'I6'],
      blind_spot: 'Three quarters of the spearhead year are gone and SEA bookings are below where they started.',
    } },
  ],

  us_spearhead: [
    { reactions: [
      R('harbor_ridge', 'Welcomes the budget and asks for it to fund co-marketing and its growth rebate.', 'The rebate is paid from the international growth budget.', ['C3', 'I7'], [['us_sales_index', 6]], 'high'),
      R('tallgrass', 'Offers price matches on dosing pumps, where Vireon lists 10% above local makers.', 'Vireon carries a 12% surcharge; Tallgrass pays no tariff.', ['M5', 'P4', 'T1'], [['us_lost_on_price_pct', 4], ['us_sales_index', -4]], 'high'),
      R('us_rivals', 'Keelson and Bramwell defend their accounts with service bundles.', 'They took 112 of Vireon\'s lost US deals in two years.', ['P2', 'P3'], [['us_sales_index', -3]]),
      R('regional_sales', 'Chase North America bookings at 1.5x and discount to win volume.', 'Incentives and budget now point the same way.', ['I3'], [['us_sales_index', 6], ['us_lost_on_price_pct', -2]], 'high'),
      R('sea_team', 'Morale drops: flat quotas, no new investment, and a rival service centre nearby.', 'The market growing fastest gets nothing.', ['I4', 'P5', 'M1'], [['sea_sales_index', -5]]),
      R('brno', 'Overtime to absorb new US separator orders on top of the 11 open ones.', 'Hours are already under 400 a week.', ['B1', 'O3'], [['brno_hours_us', 8]], 'high'),
      R('finance', 'Warns each new US separator order earns 18%, not 31%.', 'Duty on list plus 23% commission.', ['O1', 'O4'], []),
    ], response: {
      options: [O('a', 'Add a 10% surcharge on new US separator orders', [['us_sep_surcharge_pct', 10]]), O('b', 'Hold prices to win volume'), O('c', 'Study bringing US final assembly forward ([TO CHECK] cost and duty treatment)')],
      pick: 'b', why: 'The spearhead is about volume; a surcharge would undercut it in the first quarter.', evidence: ['D2', 'P1'],
      blind_spot: 'Volume grows at 18% margin, and the growth rebate is paid from the same budget.',
    } },
    { reactions: [
      R('harbor_ridge', 'Claims the 3% growth rebate on recovering volume.', 'The rebate is paid from the international growth budget.', ['I7', 'H1'], [['us_sales_index', 3]], 'high'),
      R('tallgrass', 'Wins deals where Brno delivery dates slip.', 'An 8-week lead time beats a stretched European supply chain.', ['P4', 'B1'], [['us_sales_index', -5]]),
      R('us_service_customers', 'Discount requests rise at renewal; two contracts lapse.', 'New equipment is sold on discounts, so they want service discounts too.', ['R1', 'R2'], [['us_renewal_pct', -5]], 'high'),
      R('services', 'Asks to lift the US hiring freeze to cover the new installed base.', '27 field engineers for a growing base.', ['X2', 'R2'], [['us_renewal_pct', 2]]),
      R('sea_rival', 'Takes share in Vietnam and Malaysia while Vireon stands still.', 'No new Vireon investment in SEA.', ['P5', 'M1'], [['sea_sales_index', -5]]),
      R('sea_customers', 'Pilot talks stall without application engineering support.', 'Proposal\'s EUR 0.8M engineering line is not funded.', ['S1'], [['sea_sales_index', -3]]),
    ], response: {
      options: [O('a', 'Borrow two Tampere fitters for Brno through Q3', [['brno_hours_us', 34]]), O('b', 'Discount US renewals by 5%', [['us_renewal_pct', 4]]), O('c', 'Add the 10% surcharge now', [['us_sep_surcharge_pct', 10]])],
      pick: 'a', why: 'Lost deals on lead time are now the visible risk; each fitter adds about 17 hours a week.', evidence: ['B1', 'B2', 'P3'],
      blind_spot: 'Margin is still 18% on every separator shipped.',
    } },
    { reactions: [
      R('us_trade', 'Holds the 15% tariff; talks with the EU continue.', 'Trade leverage is worth more unused.', ['T2', 'T4'], [['tariff_end_prob_pct', 4]], 'med'),
      R('tallgrass', 'Cuts dosing-pump prices about 3% in Vireon\'s target states.', 'Defend share against a funded push.', ['P4', 'M5'], [['us_lost_on_price_pct', 5], ['us_sales_index', -4]]),
      R('harbor_ridge', 'Asks for a higher commission to keep pushing Vireon against cheaper local products.', 'Its effort per sale is rising.', ['C3'], [['us_sales_index', 2]]),
      R('sea_team', 'Two Singapore sellers leave for a regional competitor.', 'No investment and no accelerator.', ['I4', 'X2'], [['sea_sales_index', -6]], 'high'),
    ], response: {
      options: [O('a', 'Hold course; keep prices'), O('b', 'Add a 10% surcharge on new orders', [['us_sep_surcharge_pct', 10], ['us_sales_index', -4]]), O('c', 'Shift EUR 1M back to Singapore')],
      pick: 'b', why: 'Volume is up but margin is not; finance insists.', evidence: ['O4', 'D2'],
      blind_spot: 'A surcharge now hits the same customers the spearhead just won with list prices.',
    } },
  ],

  sea_realigned: [
    { reactions: [
      R('prot_customers', 'Accept delivery: price protection is honoured on the four open orders.', 'Their request was granted.', ['O2'], [], 'high'),
      R('harbor_ridge', 'Complains the surcharge makes new quotes harder; asks for a temporary commission top-up.', 'New US separator quotes are 10% higher.', ['C3', 'L2'], [['us_sales_index', -4]], 'high'),
      R('tallgrass', 'Uses the surcharge in quotes against Vireon.', 'Local makers pay no tariff.', ['P4', 'M5'], [['us_lost_on_price_pct', 4], ['us_sales_index', -3]]),
      R('sales_director', 'Starts Jakarta and Ho Chi Minh City hiring in January.', 'The bonus now counts SEA bookings.', ['S1'], [['sea_sales_index', 6]], 'high'),
      R('sea_team', 'Backs the plan; new hires earn commission from day one.', 'The no-commission rule for new hires is gone.', ['X2', 'S1'], [['sea_sales_index', 5]], 'high'),
      R('sea_customers', 'Utilities using application engineering support order pilot units at par.', 'Local engineering help, par price, 0-5% tariffs.', ['M1', 'T3', 'M5'], [['sea_sales_index', 8]]),
      R('brno', 'Trains successors and runs overtime on the US orders.', 'Hours are below 400 after two fitters left.', ['B1', 'B2'], [['brno_hours_us', 10]], 'high'),
      R('finance', 'Confirms new US separator orders earn about 24% with the surcharge, against 18% without.', 'Margin math from the case.', ['O4', 'O1'], []),
    ], response: {
      options: [O('a', 'Borrow two Tampere fitters for Brno through March', [['brno_hours_us', 34]]), O('b', 'Hire two fitters in Brno ([TO CHECK] time to hire)'), O('c', 'Accept the shortfall')],
      pick: 'a', why: 'The 11 orders ship by 26 March; each fitter adds about 17 hours a week.', evidence: ['B1', 'B2', 'O1'],
      blind_spot: 'Tampere\'s own European orders lose two fitters for a quarter.',
    } },
    { reactions: [
      R('sea_rival', 'Matches Vireon at par and bundles local service.', 'Defends its Ho Chi Minh City investment.', ['P5', 'M5'], [['sea_sales_index', -4]]),
      R('sea_customers', 'Pilot units convert to orders; utilities ask for local service guarantees.', 'The service network line is funded (EUR 1.5M).', ['S1', 'M1'], [['sea_sales_index', 7]], 'high'),
      R('regional_sales', 'Without a North America-only accelerator, sellers split effort between SEA and Europe.', 'Commission now rewards SEA bookings too.', ['I3'], [['sea_sales_index', 3], ['us_sales_index', -2]]),
      R('us_service_customers', 'One more customer lapses after asking for a discount.', 'Peers lapsed in Q3 2026.', ['R1', 'R2'], [['us_renewal_pct', -2]]),
      R('services', 'Offers multi-year renewals at list price with a response-time guarantee.', 'Keep list price without losing contracts.', ['D1', 'R2'], [['us_renewal_pct', 3]]),
      R('harbor_ridge', 'Moves some effort to other suppliers\' lines.', 'Fewer US growth rebates in sight.', ['I7', 'H1'], [['us_sales_index', -3]]),
    ], response: {
      options: [O('a', 'Keep plan; review surcharge if US lost-on-price passes 50%'), O('b', 'Cut the surcharge to 5%', [['us_sep_surcharge_pct', -5]]), O('c', 'Give Harbor Ridge a temporary commission top-up', [['us_sales_index', 3]])],
      pick: 'a', why: 'US lost-on-price is high but below the level that would justify giving margin back.', evidence: ['P1', 'O4'],
      blind_spot: 'US share keeps sliding slowly; this plan accepts that for 2027.',
    } },
    { reactions: [
      R('sea_customers', 'Repeat orders from utilities that piloted in Q1.', 'Service guarantees are in place.', ['M1', 'S1'], [['sea_sales_index', 6]], 'high'),
      R('sea_rival', 'Cuts price in Vietnam.', 'Losing pilots to Vireon.', ['P5'], [['sea_sales_index', -3]]),
      R('tallgrass', 'Keeps winning lead-time deals in the US.', '8-week lead times.', ['P4', 'P3'], [['us_sales_index', -3]]),
      R('us_trade', 'Holds the 15% tariff; talks continue.', 'No reason to give up leverage yet.', ['T2', 'T4'], [['tariff_end_prob_pct', 4]]),
      R('finance', 'Releases the last tranche of the EUR 6M.', 'SEA bookings are ahead of the start point.', ['S1'], []),
    ], response: {
      options: [O('a', 'Stay the course'), O('b', 'Prepare a US re-entry plan in case tariffs end'), O('c', 'Raise the surcharge')],
      pick: 'b', why: 'The tariff-end odds are the one input that could flip the choice; a ready plan is cheap.', evidence: ['T4', 'D4'],
      blind_spot: 'If tariffs end, Harbor Ridge\'s rebate would draw on the same growth budget [TO CHECK].',
    } },
  ],
};

// The recorded run also carries the event feed a live run would show (no model reasoning: none was recorded).
const FEED = [];
const nameOf = id => CS.actors.find(a => a.id === id)?.name || id;
const fmtV = (k, v) => formatValue(CS.vars[k]?.unit, v);
function play(move) {
  const st = initialState(CS, move);
  const start = { ...st };
  const emit = ev => FEED.push({ opt: move.label, ...ev });
  const engine = list => list.forEach(a => emit({ kind: 'engine', text: `${CS.vars[a.var]?.label || a.var}: ${fmtV(a.var, a.from)} → ${fmtV(a.var, a.to)}` }));
  const log = SCRIPT[move.id].map((rd, r) => {
    emit({ kind: 'quarter', text: Q[r] });
    emit({ kind: 'ask', text: `Asking ${rd.reactions.length} players and leadership how they respond: ${rd.reactions.map(x => nameOf(x.actor)).join(', ')}` });
    const applied = [];
    for (const x of rd.reactions) { emit({ kind: 'reaction', who: nameOf(x.actor), text: x.act }); const a = applyEffects(CS, st, x.effects); engine(a); applied.push(...a.map(y => ({ ...y, by: x.actor }))); }
    const surprises = drawSurprises(CS, st, r, SEED);
    surprises.forEach(s => { emit({ kind: 'surprise', text: s.text }); const a = applyEffects(CS, st, s.effects, { surprise: true }); engine(a); applied.push(...a.map(y => ({ ...y, by: s.id }))); });
    const chosen = rd.response.options.find(o => o.id === rd.response.pick);
    emit({ kind: 'leader', text: `Options: ${rd.response.options.map(o => o.label).join(' / ')}. Picked: ${chosen.label}`, blind: rd.response.blind_spot });
    { const a = applyEffects(CS, st, chosen.effects, { leader: true }); engine(a); applied.push(...a.map(y => ({ ...y, by: 'leadership' }))); }
    return { round: r + 1, quarter: Q[r], reactions: rd.reactions, surprises, response: rd.response, applied, state: { ...st }, derived: derived(CS, st) };
  });
  return { move: { ...move, preset: true }, vars: CS.vars, start, startDerived: derived(CS, start), log, final: { ...st }, finalDerived: derived(CS, st) };
}

const moves = MOVES.map(play);
for (const m of moves) console.log(m.move.id, JSON.stringify(m.final), JSON.stringify(m.finalDerived), m.log.map(l => l.surprises.map(s => s.id)));

const brief = {
  headline: 'Southeast Asia is the better spearhead, but only if the December incentive review rewrites the 2027 plan. As written, the plan pulls money and effort back to the US within two quarters.',
  plan: [
    { action: 'Rewrite the 2027 incentive plan so SEA bookings count for the sales director, sellers and share awards', owner: 'Elina Kallio (CEO)', when: 'December 2026 review' },
    { action: 'Lend two Tampere fitters to Brno until the 11 US orders ship; correct the dashboard reading', owner: 'Aino Niemi (COO)', when: 'This week' },
    { action: 'Add a 10% surcharge to new US separator orders; honour price protection on the 4 open orders', owner: 'Jonas Lehto (CCO)', when: 'Before the next quote' },
    { action: 'Release the EUR 6M in tranches against SEA bookings, service network line first', owner: 'Mikko Saar (CFO)', when: 'Q1 2027' },
    { action: 'Offer multi-year US service renewals at list with a response-time guarantee', owner: 'Oskari Laine (EVP Lifecycle Services)', when: 'Q4 2026 renewals' },
    { action: 'Draft a US re-entry plan triggered by tariff-end odds above 70%', owner: 'Sales director', when: 'By end Q1 2027' },
  ],
  moves: [
    { move: 'sea_as_proposed', chain: ['Q1: the sales director spends time on Harbor Ridge and a US office, where the bonus is; SEA hiring starts late', 'Q1: Singapore sellers see 1.5x commission only in North America; new SEA roles stay unfilled', 'Q2: the sales director proposes moving EUR 1M to a US office pilot, and leadership agrees', 'Q3: Harbor Ridge objects to a Vireon US office and pushes other suppliers; US bookings fall too', 'End: SEA bookings below the start (85) and US below today (91): neither market gets a funded push'], verdict: 'Right market, wrong incentives. In the simulation EUR 1M drifts to a US office pilot in Q2, and SEA bookings end below the starting point (index 85).', breaks_on: ['Sales director bonus 60% on US bookings plus a US-office bonus (I1, I2)', 'No commission for new SEA hires for six months (I5)', 'Incentives can only change at the start of a fiscal year (I8)'], strengthen: ['Rewrite I1-I6 at the December 2026 review so SEA bookings count', 'Ring-fence the EUR 6M; no reallocation without a leadership decision', 'Fund the service network line first: local service decides SEA orders'] },
    { move: 'us_spearhead', chain: ['Q1: Harbor Ridge and sellers chase US volume; incentives already point there', 'Q1: Tallgrass price-matches dosing pumps where Vireon lists 10% above local makers', 'Q2: new orders queue at Brno, already under 400 hours; Tallgrass wins on lead time', 'Q3: finance forces a 10% surcharge, hitting the customers the push just won', 'End: US bookings still below today (97), SEA loses sellers (71)'], verdict: 'Incentives line up, but US bookings still end below today (index 97): rivals with no tariff and faster lead times absorb the push. Margin is 18% until a late surcharge, and SEA loses sellers (index 71).', breaks_on: ['15% tariff plus 23% commission: 18% margin on every separator', 'Tallgrass lead times beat Brno while Brno is under 400 hours/week', 'Harbor Ridge rebate draws on the same growth budget (I7)'], strengthen: ['Only with a decision on US final assembly ([TO CHECK] cost and duty)', 'Surcharge new orders from day one, not after volume is won', 'Keep a minimum SEA budget to hold the Singapore team'] },
    { move: 'sea_realigned', chain: ['Q1: with SEA bookings in the bonus, the sales director starts Jakarta and Ho Chi Minh City hiring in January', 'Q1: two Tampere fitters move to Brno, so the 11 US orders keep shipping', 'Q2: pilot units convert to orders; the funded service network answers the regional rival', 'Q3: repeat orders from Q1 pilots; leadership prepares a US re-entry plan in case tariffs end', 'End: SEA bookings up (118), Brno above 400 hours, new US separator margin about 24%'], verdict: 'Holds up best in the simulation: SEA bookings grow (index 118), Brno gets back above 400 hours, and margin on new US separator orders recovers to about 24%.', breaks_on: ['US share keeps sliding; this plan accepts that for 2027', 'Borrowing Tampere fitters thins European capacity for a quarter', 'A tariff deal would reopen the US case mid-year'], strengthen: ['Pre-write a US re-entry plan triggered by the tariff-end odds', 'Honour price protection on the 4 open orders to keep those customers', 'Multi-year service renewals at list with a response-time guarantee'] },
  ],
  decision_points: [
    { when: 'Dec 2026', trigger: 'the annual incentive review', owner: 'Elina Kallio (CEO)', action: 'rewrite the 2027 plan to count SEA bookings; this is the only window before 2028' },
    { when: 'Now', trigger: 'Brno hours below 400 a week since 9 Nov', owner: 'Aino Niemi (COO)', action: 'borrow or hire fitters before the 11 orders slip; update the dashboard reading' },
    { when: 'Now', trigger: 'separator tariff at 15% (tripwire fired 21 Oct)', owner: 'Jonas Lehto (CCO)', action: 'surcharge new US separator orders; honour price protection on the 4 open orders' },
    { when: 'End Q1 2027', trigger: 'SEA pilots not converting', owner: 'Mikko Saar (CFO)', action: 'release the remaining budget tranches only against bookings' },
    { when: 'Any day', trigger: 'tariff-end odds above 70%', owner: 'Sales director', action: 'activate the US re-entry plan and revisit the spearhead' },
  ],
  contingencies: [
    { if: 'US and EU agree a tariff deal', then: 'separator margin returns toward 31%; reopen the US case and check how the Harbor Ridge rebate is funded' },
    { if: 'another Brno fitter leaves', then: 'move a further Tampere fitter; tell the 7 unprotected customers about dates early' },
    { if: 'US renewals fall below 80%', then: 'offer multi-year renewals at list with a service guarantee rather than discounts' },
    { if: 'the SEA rival undercuts on price', then: 'compete on service response, which the funded service network supports' },
  ],
  risks: [
    { risk: 'The organisation follows the bonus plan, not the strategy', evidence: ['I1', 'I3', 'I6'] },
    { risk: 'Brno misses ship dates on the 11 US orders', evidence: ['B1', 'B3', 'O3'] },
    { risk: 'US service base erodes through discount-driven lapses', evidence: ['R1', 'R2'] },
    { risk: 'Spearhead budget competes with the Harbor Ridge rebate', evidence: ['I7', 'C3'] },
  ],
  signals: [
    { signal: 'Brno assembly hours for US orders', threshold: 'below 400/week', source: 'brno_assembly_hours_weekly.csv' },
    { signal: 'US service renewals at list', threshold: 'below 90%; act below 80%', source: 'us_service_renewals_quarterly.csv' },
    { signal: 'Odds US tariffs end within 12 months', threshold: 'above 70%', source: 'prediction market' },
    { signal: 'Effective US duty on EU dosing pumps', threshold: 'below 5%', source: 'USITC import data' },
    { signal: 'US lost deals lost on price', threshold: 'above 50% (surcharge review)', source: 'Harbor Ridge pipeline' },
    { signal: 'SEA bookings vs plan', threshold: '[TO CHECK] plan figure', source: 'deals_closed_monthly.csv' },
  ],
  open_questions: [
    'Is the EUR 6M spearhead budget the same pot as the international growth budget that pays the Harbor Ridge rebate? [TO CHECK]',
    'What would US final assembly cost, and would it change the duty owed? [TO CHECK]',
    'What SEA booking target makes the EUR 6M worth it? [TO CHECK]',
    'Can Tampere spare two fitters through March without delaying European orders? [TO CHECK]',
  ],
};

const discover_ai = [
  { id: 'ai-1', kind: 'ai', severity: 'high', title: 'The incentive plan can only be changed in December', chain: ['Incentives change only at the start of a fiscal year', 'Next review: December 2026', 'Miss it and the US-weighted plan runs all of 2027', 'Share awards also ignore SEA until 2028'], evidence: ['I8', 'I1', 'I6'] },
  { id: 'ai-2', kind: 'ai', severity: 'medium', title: 'The next US loss reason is lead time, not price', chain: ['Tallgrass has 8-week lead times', 'Brno is short of hours', 'Lead time is already the third loss reason', 'Holding prices does not fix late delivery'], evidence: ['P3', 'P4', 'B1'] },
  { id: 'ai-3', kind: 'ai', severity: 'medium', title: 'A surcharge could turn 4 price-protection requests into 11', chain: ['4 of 11 open-order customers already ask for protection', 'US service customers are lapsing after discount requests', 'A surcharge on open orders gives the other 7 a reason to ask too'], evidence: ['O2', 'R1'] },
  { id: 'ai-4', kind: 'ai', severity: 'low', title: 'A tariff deal would flip the case within the spearhead year', chain: ['Tariff-end odds 27% today, about 50% in May 2025', 'If tariffs end, US margin returns toward 31%', 'The spearhead decision assumes tariffs stay high'], evidence: ['T4', 'D4', 'O1'] },
];

const asOption = m => ({ ...m, preset: true });
const setup = {
  text: 'Invest next year\'s 6 million euro spearhead market budget in Southeast Asia, building on the Singapore team, and do not make the US the spearhead market this year.',
  move: asOption(MOVES[0]),
  counters: [asOption(MOVES[1]), asOption(MOVES[2])],
  assumptions: [
    { text: 'Demand for dosing pumps in Southeast Asia keeps growing at least 8% a year.', evidence: ['M1', 'S2'], watch: 'SEA dosing-pump market growth below 8%' },
    { text: 'US tariffs on EU-made pumps stay high.', evidence: ['T4', 'T5'], watch: 'Tariff-end odds above 70%, or US duty below 5%' },
    { text: 'One focused market grows revenue faster than splitting EUR 6M across two.', evidence: ['S2'], watch: 'SEA bookings vs plan [TO CHECK] plan figure' },
    { text: 'The people executing the plan are rewarded for Southeast Asia bookings.', evidence: ['I1', 'I3', 'I5', 'I6'], watch: 'Share of 2027 incentive components that count SEA bookings' },
  ],
  missing: ['SEA booking target that makes the EUR 6M worth it [TO CHECK]', 'Whether the spearhead budget is the same pot as the international growth budget [TO CHECK]'],
};

const run = { status: 'delivered', mode: 'recorded', caseId: 'vireon', caseName: 'Vireon', title: 'Vireon 2027 spearhead market', rounds: 3, seed: SEED, models: { fast: 'recorded', deep: 'recorded' }, moves, brief, feed: FEED, meter: { calls: 0, prompt_tokens: 0, completion_tokens: 0, cached_tokens: 0, cost_usd: 0 } };
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'recorded-run.json'), JSON.stringify({ note: 'Recorded run written in the live schema. Numbers come from the world model. Reactions are simulated, not forecasts.', run, discover_ai, setup }, null, 1));
console.log('wrote recorded-run.json');
