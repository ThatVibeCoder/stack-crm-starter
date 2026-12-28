// What a lead's stage means: its name to show, its kind (open, won or lost) and its color.
// Ask here instead of comparing names, so stages can be renamed later without changing the screens.
const STAGES = {
  New: { kind: 'open', color: 'new' }, Talking: { kind: 'open', color: 'talking' }, Proposal: { kind: 'open', color: 'proposal' },
  Won: { kind: 'won', color: 'won' }, Lost: { kind: 'lost', color: 'lost' },
};
export const stageOf = (lead) => ({ name: lead.stage, ...STAGES[lead.stage] });
