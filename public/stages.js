// The business's own stages, from the server: { id, name, kind, color, position }. A lead holds only its stage_id.
// The owner may rename them, so ask about `kind` (open, won or lost) and show `name`. Never compare names.
let stages = [];
export const setStages = (list) => { stages = list; };
export const stageList = () => stages;
const UNKNOWN = { id: '', name: 'Another stage', kind: 'open', color: 'gray', position: Infinity };
export const stageOf = (lead) => stages.find((stage) => stage.id === lead.stage_id) ?? UNKNOWN;
