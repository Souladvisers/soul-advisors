// eLearning: the four playbooks, their sections (for reading progress) and the end-of-module tests.
// The answers live here on the server only; pages get the questions without them.
// Each question: q, options (first one listed is NOT necessarily correct: `a` is the index of the right one),
// why (shown after the test) and section (the playbook section to review).

export const PASS_MARK = 0.8;

export const MODULES = [
  {
    id: 'financial-planning', title: 'Financial Planning Playbook', short: 'Financial Planning', path: '/financial-planning',
    sections: ['intro', 'wheel', 'lifecycle', 'protection', 'savings', 'investment', 'retirement', 'education', 'estate', 'priorities', 'gaps', 'presentation', 'review', 'cpf', 'regulations', 'common'],
    questions: [
      { q: 'Which of these is NOT one of the six areas of the Planning Wheel?', options: ['Protection', 'Education', 'Estate', 'Tax filing'], a: 3, why: 'The six areas are Protection, Savings, Investment, Retirement, Education and Estate.', section: 'wheel' },
      { q: 'A client walks in worried about one thing in particular. Where on the Planning Wheel should you start?', options: ['Always with Protection, because it is the foundation', 'Where the client is most anxious', 'With Retirement, because it has the biggest numbers', 'With whatever product is running a campaign this month'], a: 1, why: 'The wheel has no mandatory entry point. Start where the client is most anxious; then ask to share two other areas people in their situation often overlook.', section: 'wheel' },
      { q: 'Using the Human Life Value formula, what is the basic life cover needed for a client earning $5,000 a month with 20 years to retirement (before adding the mortgage, education fund or buffer)?', options: ['$100,000', '$600,000', '$1,200,000', '$1,800,000'], a: 2, why: 'Annual income × years to retirement: $5,000 × 12 × 20 = $1,200,000. Then add liabilities and goals, and subtract existing cover to find the gap.', section: 'protection' },
      { q: 'A client has a tight budget for protection. In what order does the playbook suggest prioritising?', options: ['Death, then disability, then CI, then hospitalisation', 'Hospitalisation, then CI, then death, then disability', 'CI, then death, then hospitalisation, then disability', 'Disability, then hospitalisation, then death, then CI'], a: 1, why: 'Hospitalisation first (medical costs are unpredictable), then CI (most impactful in working years), then death (dependants), then disability.', section: 'protection' },
      { q: 'How large an emergency fund should a self-employed client or business owner aim for?', options: ['1 month of essential expenses', '3 months', '6 months', '9 to 12 months'], a: 3, why: 'Single or renting: 3 months. Married or a property owner: 6 months. Self-employed or business owner: 9 to 12 months.', section: 'savings' },
      { q: 'In the 50/30/20 framework, what is the 20% for?', options: ['Needs such as housing, food and transport', 'Wants such as dining out and holidays', 'The future: savings, investments, insurance premiums and CPF top-ups', 'Paying down credit card debt only'], a: 2, why: '50% needs, 30% wants, 20% future. "Pay yourself first."', section: 'savings' },
      { q: 'Why does a regular-premium ILP have "built-in" dollar-cost averaging?', options: ['The insurer guarantees the unit price', 'Fixed monthly contributions buy more units when prices are low and fewer when they are high', 'The fund switches to cash when markets fall', 'Premiums are only invested when the market is rising'], a: 1, why: 'Regular contributions smooth out volatility over time because the same amount buys more units in a downturn.', section: 'investment' },
      { q: 'At the presentation meeting, which question invites the most engagement when you open the floor?', options: ['"Do you have any questions?"', '"What questions do you have?"', '"Shall we sign today?"', '"Is everything clear?"'], a: 1, why: '"What questions do you have?" invites engagement; "Do you have any questions?" signals you expect none.', section: 'presentation' },
      { q: 'A client has a will leaving everything to their spouse. What happens to their CPF money when they die?', options: ['It follows the will, so it goes to the spouse', 'CPF does not pass through the will; it follows the CPF nomination, and without one it goes to the Public Trustee\'s Office', 'It is split equally between all family members', 'It is paid to the employer\'s group insurer'], a: 1, why: 'CPF needs its own nomination. It does not follow the will.', section: 'estate' },
      { q: 'What does the playbook name as the most common MAS complaint area?', options: ['Late premium reminders', 'Churning: replacing existing policies unnecessarily to earn commission', 'Recommending term instead of whole life', 'Meeting clients outside office hours'], a: 1, why: 'Every replacement must be justified by a clear benefit to the client, analysed objectively and documented.', section: 'regulations' },
    ],
  },
  {
    id: 'factfinding', title: 'Fact-Finding Playbook', short: 'Fact-Finding', path: '/factfinding',
    sections: ['why', 'mindset', 'prepare', 'structure', 'open', 'spin', 'listening', 'income', 'debt', 'health', 'family', 'transition', 'objections', 'documentation', 'scenarios'],
    questions: [
      { q: 'In a good fact-find, roughly how much of the time should the client be talking?', options: ['About 30%', 'About 50%', 'About 70%', 'About 90%'], a: 2, why: 'The 70/30 rule: the client speaks about 70% of the time, and most of your 30% is questions.', section: 'mindset' },
      { q: 'You ask a meaningful question and the client goes quiet. What should you do?', options: ['Rephrase the question straight away', 'Move on to the next question to save time', 'Let the silence run; count to five before you speak', 'Suggest an answer to help them'], a: 2, why: 'The silence is them thinking. The answer after a pause is usually more honest and more valuable.', section: 'mindset' },
      { q: 'Which opening question surfaces the client\'s emotional trigger before any factual question?', options: ['"Can I get your full name as per NRIC?"', '"What made you decide now was the right time to look at this?"', '"How much insurance do you have now?"', '"What is your budget per month?"'], a: 1, why: 'The emotional trigger is what will close the case later. Find it early.', section: 'open' },
      { q: '"If your income stopped tomorrow due to illness, how long could your family keep their lifestyle on your savings?" What type of SPIN question is this?', options: ['Situation', 'Problem', 'Implication', 'Need-payoff'], a: 2, why: 'Implication questions explore what happens if the problem is not solved, and let the client do the maths themselves.', section: 'spin' },
      { q: 'What is the purpose of a Need-payoff question?', options: ['To collect factual background', 'To help the client say in their own words why solving the problem matters, so they sell themselves', 'To handle a price objection', 'To close on the spot'], a: 1, why: 'Need-payoff questions let the client articulate the value of the solution.', section: 'spin' },
      { q: 'What is the recommended way to ask about income?', options: ['"How much do you earn?"', '"What is your monthly salary?"', 'Offer a range: "is it in the $4,000–6,000 range, or higher?"', 'Skip it and estimate from their job title'], a: 2, why: 'A range feels like a category, not an audit. It is less threatening and gets a more accurate answer.', section: 'income' },
      { q: 'The cash flow analysis shows the client spends more than they earn. What should your first recommendation be?', options: ['A low-premium plan so they at least have something', 'How to free up cash, not another commitment', 'An ILP so their money grows faster', 'Nothing; end the meeting politely'], a: 1, why: 'Never recommend a premium the client cannot afford. This is both ethical and required under MAS suitability guidelines.', section: 'debt' },
      { q: 'Why does full health disclosure matter to the client?', options: ['It lowers the premium', 'Non-disclosure is the most common reason claims are contested; declaring upfront protects their future claims', 'It is only needed for policies over $1 million', 'It speeds up the medical exam'], a: 1, why: 'Frame disclosure as protection, not interrogation. If it is declared and accepted, the claim cannot be disputed on those grounds.', section: 'health' },
      { q: 'The client says: "I already have insurance through my company." What is the best response?', options: ['Tell them group cover is worthless', 'Agree and skip protection', 'Capture it, and explain that group cover usually ends if they change jobs and is often much lower than their own needs', 'Ask them to cancel it'], a: 2, why: 'Acknowledge it, record it, and factor its limits into the full picture.', section: 'objections' },
      { q: 'When must the Financial Needs Analysis (FNA) be completed?', options: ['Before any recommendation is made', 'Within 14 days after the sale', 'Only if the client asks for it', 'At the first annual review'], a: 0, why: 'Back-dating or completing the FNA as a formality after the sale is a serious compliance breach.', section: 'documentation' },
    ],
  },
  {
    id: 'islamic-finance', title: 'Islamic Finance Playbook', short: 'Islamic Finance', path: '/islamic-finance',
    sections: ['intro', 'principles', 'glossary', 'screening', 'funds', 'purification', 'takaful', 'zakat-intro', 'zakat-invest', 'zakat-insur', 'zakat-calc', 'faraid', 'hibah', 'wasiat', 'waqf', 'cpf-islam', 'conversation', 'scenarios'],
    questions: [
      { q: 'What is riba?', options: ['Excessive uncertainty in a contract', 'Any predetermined fixed return on money, such as interest', 'Gambling or pure speculation', 'Obligatory almsgiving'], a: 1, why: 'Riba (interest or usury) is one of the most serious prohibitions in Islamic finance.', section: 'principles' },
      { q: 'Why is conventional insurance considered problematic by some scholars, and how does Takaful address it?', options: ['It is too expensive; Takaful is cheaper', 'It contains gharar (uncertainty) in a commercial exchange; Takaful uses mutual contributions (tabarru\') to a shared fund', 'It pays claims too slowly; Takaful pays faster', 'It is not regulated by MAS'], a: 1, why: 'Takaful is based on mutual solidarity and donation, with no riba and gharar minimised by transparency.', section: 'takaful' },
      { q: 'In Takaful, who does the surplus in the fund belong to?', options: ['The Takaful operator', 'The participants', 'MUIS', 'The government'], a: 1, why: 'The operator manages the fund for a fee; the surplus belongs to the participants.', section: 'takaful' },
      { q: 'In the financial ratio screen, a common threshold is that interest-bearing debt must be less than what share of total assets?', options: ['5%', '15%', '33%', '50%'], a: 2, why: 'Common thresholds: interest-bearing debt under 33% of total assets, interest income under 5% of revenue.', section: 'screening' },
      { q: 'A client has $50,000 in a Shariah fund whose purification rate is 0.4% a year. What should they donate, and is it Zakat?', options: ['$200, and it counts as Zakat', '$200, and it is not Zakat; it is disposal of impure income', '$1,250, as Zakat', 'Nothing; screened funds need no purification'], a: 1, why: '$50,000 × 0.4% = $200. Purification is separate from Zakat.', section: 'purification' },
      { q: 'How is Zakat on investments worked out, once the nisab and a full lunar year are met?', options: ['2.5% of the profit only', '2.5% of the full market value', '10% of capital gains', '1% of premiums paid'], a: 1, why: 'The rate is 2.5% of the total market value, not just the profit or gain.', section: 'zakat-invest' },
      { q: 'Which of these is excluded from the Zakat calculation?', options: ['Cash savings above living expenses', 'An ILP\'s investment account value', 'The primary residence the client lives in', 'The surrender value of an endowment'], a: 2, why: 'The home you live in, a personal car, personal items and tools of trade are not included.', section: 'zakat-calc' },
      { q: 'What is the limit on a Wasiat?', options: ['Up to 1/2 of the estate, to anyone', 'Up to 1/3 of the net estate, to non-heirs (unless all other heirs consent)', 'The whole estate, if witnessed', 'Up to 1/8 of the estate, to the spouse'], a: 1, why: 'A Wasiat cannot override Faraid. The other 2/3 goes by Faraid shares.', section: 'wasiat' },
      { q: 'Why does Hibah fall outside Faraid?', options: ['Because it is registered with CPF', 'Because ownership passes during the donor\'s lifetime, so the asset is no longer in the estate', 'Because MUIS exempts all gifts', 'Because it only applies to non-Muslims'], a: 1, why: 'Hibah is a lifetime transfer completed on acceptance. It must be genuine and properly documented.', section: 'hibah' },
      { q: 'A Muslim man nominated his first wife for his CPF 20 years ago, then divorced and remarried without updating it. Who receives his CPF?', options: ['His heirs under Faraid', 'His current wife, automatically', 'His first wife, because CPF follows the nomination under civil law', 'The Public Trustee, because the nomination lapsed on divorce'], a: 2, why: 'CPF is civil law and not part of the estate. Ask every Muslim client when they last checked their CPF nomination.', section: 'cpf-islam' },
    ],
  },
  {
    id: 'estate-planning', title: 'Estate Planning Playbook', short: 'Estate Planning', path: '/estate-planning',
    sections: ['overview', 'checklist', 'legal', 'faraid', 'fatwa', 'intestate', 'wills', 'trusts', 'incapacity', 'assets', 'scenarios', 'process', 'disputes', 'minors'],
    questions: [
      { q: 'A will is witnessed by someone who is also a beneficiary. What is the effect?', options: ['The whole will is invalid', 'Their gift under the will is invalidated', 'Nothing, if a lawyer drafted it', 'The gift is halved'], a: 1, why: 'Use two independent witnesses who are not beneficiaries.', section: 'wills' },
      { q: 'What happens to an existing will when the client marries in Singapore?', options: ['Nothing changes', 'It is revoked automatically', 'Only the guardianship clause is cancelled', 'It is converted into a trust'], a: 1, why: 'Marriage revokes a will. Update the will after marriage, divorce or new children.', section: 'wills' },
      { q: 'A non-Muslim dies without a will, leaving a spouse and children. How is the estate shared?', options: ['All to the spouse', 'Spouse 50%, children share 50% equally', 'Children 100% equally', 'Spouse 1/8, children the rest'], a: 1, why: 'Under the Intestate Succession Act: spouse 50%, children share the other 50% equally.', section: 'intestate' },
      { q: 'A client completed an LPA form but never registered it with the Office of the Public Guardian. What is the position?', options: ['It works once a doctor signs', 'It cannot be used; registration with OPG is needed before it is valid', 'It is valid for property decisions only', 'It becomes valid automatically after 6 months'], a: 1, why: 'Not registering with OPG is one of the most common LPA mistakes.', section: 'incapacity' },
      { q: 'When does an Advance Medical Directive (AMD) apply?', options: ['For any medical decision when the client is in hospital', 'Only when the client is terminally ill and unconscious, to refuse extraordinary life-sustaining treatment', 'When the client loses mental capacity for financial matters', 'Whenever the family agrees'], a: 1, why: 'The AMD does not cover day-to-day medical decisions; the LPA and ACP cover the broader ground.', section: 'incapacity' },
      { q: 'Under the 2019 MUIS fatwa, what happens to a joint tenancy HDB flat when a Muslim joint owner dies?', options: ['50% goes to Faraid heirs', 'The surviving joint tenant owns the whole flat; no nuzriah or hibah ruqba document is needed', 'It goes to the Syariah Court to decide', 'It must be sold and the proceeds split'], a: 1, why: 'Entering a joint tenancy shows the intention for the right of survivorship. Owners who want Faraid to apply can convert to tenancy-in-common.', section: 'fatwa' },
      { q: 'A Muslim man leaves a $300,000 estate (after debts) to his wife, one son and one daughter. What is the daughter\'s share?', options: ['$37,500', '$87,500', '$131,250', '$175,000'], a: 1, why: 'Wife 1/8 = $37,500. The remaining $262,500 is split 2:1, so the son gets $175,000 and the daughter $87,500.', section: 'faraid' },
      { q: 'A CPF member nominates their 10-year-old child and dies. What happens to the child\'s share?', options: ['It is paid to the surviving parent', 'CPF Board transfers it to the Public Trustee\'s Office, which holds it until the child turns 18', 'It stays in CPF until the child is 21', 'It goes into the estate'], a: 1, why: 'The PTO holds and invests it and charges fees. A trustee or the spouse is often a better nominee.', section: 'minors' },
      { q: 'A life policy has no nomination. How much can the insurer pay to a "proper claimant" without a Grant of Probate or Letters of Administration?', options: ['Nothing at all', 'Up to $150,000', 'Up to $500,000', 'The full amount'], a: 1, why: 'Above $150,000, the insurer needs a Grant of Probate or Letters of Administration, which takes months.', section: 'minors' },
      { q: 'Which is an advantage of an insurance trust nomination over a revocable nomination?', options: ['It can be changed at any time without anyone\'s consent', 'The proceeds are protected from the deceased\'s creditors', 'The proceeds always pass through the will', 'No trustee is ever needed'], a: 1, why: 'A trust nomination creates a statutory trust with creditor protection; it is generally irrevocable without the trustee\'s consent.', section: 'minors' },
    ],
  },
];

export const moduleById = (id) => MODULES.find((m) => m.id === id);

// Questions for a test, without the answers. Options are shuffled; each keeps its original index.
export function testFor(id) {
  const m = moduleById(id);
  if (!m) return null;
  const shuffle = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  return {
    id: m.id, title: m.title, passMark: PASS_MARK,
    questions: m.questions.map((x, qi) => ({ qi, q: x.q, options: shuffle(x.options.map((t, i) => ({ i, t }))) })),
  };
}

// Mark answers: { [qi]: chosenIndex }
export function grade(id, answers) {
  const m = moduleById(id);
  const results = m.questions.map((x, qi) => {
    const chosen = Number.isInteger(answers && answers[qi]) ? answers[qi] : null;
    return { qi, q: x.q, ok: chosen === x.a, chosen: chosen == null ? null : x.options[chosen] || null, correct: x.options[x.a], why: x.why, section: x.section };
  });
  const score = results.filter((r) => r.ok).length;
  return { score, total: results.length, passed: score / results.length >= PASS_MARK, results };
}
