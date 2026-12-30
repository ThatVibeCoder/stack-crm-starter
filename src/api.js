// The list of things the screens can ask for. Rules about who may do what are in data.js.
import { contentApi } from './content-api.js';
import { Refusal } from './refusal.js';

const MAX_BODY = 1_500_000;

const ROUTES = [
  ['GET', '/api/me', async ({ data, about }) => ({ ...await data.me(), ...about })],
  ['PATCH', '/api/business', ({ data, body }) => data.saveBusiness(body)],
  ['GET', '/api/latest', ({ data }) => data.latest()],
  ['GET', '/api/connections', ({ connections }) => connections()], // owner only

  ['GET', '/api/clients', ({ data }) => data.listClients()],
  ['POST', '/api/clients', ({ data, body }) => data.addClient(body)],
  ['PATCH', '/api/clients/:id', ({ data, id, body }) => data.saveClient(id, body)],
  ['POST', '/api/clients/:id/finish-step', ({ data, id, body }) => data.finishStep('clients', id, body)],

  ['GET', '/api/stages', ({ data }) => data.listStages()],
  ['POST', '/api/stages', ({ data, body }) => data.addStage(body)], // the changes are owner only
  ['PATCH', '/api/stages/:id', ({ data, id, body }) => data.renameStage(id, body)],
  ['POST', '/api/stages/:id/move', ({ data, id, body }) => data.moveStage(id, body)],
  ['POST', '/api/stages/:id/remove', ({ data, id, body }) => data.removeStage(id, body)],

  ['GET', '/api/leads', ({ data }) => data.listLeads()],
  ['POST', '/api/leads', ({ data, body }) => data.addLead(body)],
  ['PATCH', '/api/leads/:id', ({ data, id, body }) => data.saveLead(id, body)],
  ['POST', '/api/leads/:id/finish-step', ({ data, id, body }) => data.finishStep('leads', id, body)],

  ['GET', '/api/months', ({ data }) => data.listMonths()],
  ['POST', '/api/months/open', ({ data }) => data.openMonths()],
  ['POST', '/api/months/:id/tasks', ({ data, id, body }) => data.addTasks(id, body)],
  ['PATCH', '/api/tasks/:id', ({ data, id, body }) => data.saveTask(id, body)],
  ['GET', '/api/plans', ({ data }) => data.listPlans()],
  ['POST', '/api/plans', ({ data, body }) => data.addPlan(body)],
  ['PATCH', '/api/plans/:id', ({ data, id, body }) => data.savePlan(id, body)],
  ['GET', '/api/people', ({ data }) => data.listPeople()],

  ['GET', '/api/setup', ({ data }) => data.getSetup()],
  ['PATCH', '/api/setup', ({ data, body }) => data.saveSetup(body)],
  ['GET', '/api/meetings', ({ data, query }) => data.listMeetings(query)],
  ['POST', '/api/meetings', ({ data, body }) => data.addMeeting(body)],
  ['PATCH', '/api/meetings/:id', ({ data, id, body }) => data.saveMeeting(id, body)],
  ['POST', '/api/meetings/:id/task', ({ data, id, body }) => data.promiseTask(id, body)],
  ['POST', '/api/meetings/:id/trash', ({ data, id, body }) => data.moveToTrash('meetings', id, body)],
  ['POST', '/api/meetings/:id/restore', ({ data, id, body }) => data.restore('meetings', id, body)],
  ['POST', '/api/meetings/:id/erase', ({ data, id, body }) => data.erase('meetings', id, body)],

  ['GET', '/api/to_dos', ({ data }) => data.listToDos()],
  ['POST', '/api/to_dos', ({ data, body }) => data.addToDo(body)],
  ['PATCH', '/api/to_dos/:id', ({ data, id, body }) => data.saveToDo(id, body)],
  ['POST', '/api/to_dos/:id/agent', ({ data, id, body }) => data.agentStep(id, body)],
  ['POST', '/api/to_dos/:id/trash', ({ data, id, body }) => data.moveToTrash('to_dos', id, body)],
  ['POST', '/api/to_dos/:id/restore', ({ data, id, body }) => data.restore('to_dos', id, body)],
  ['POST', '/api/to_dos/:id/erase', ({ data, id, body }) => data.erase('to_dos', id, body)],

  ['GET', '/api/trash', ({ data }) => data.listTrash()],
  ['POST', '/api/trash/empty', ({ data, body }) => data.emptyTrash(body)],
  ['POST', '/api/clients/:id/trash', ({ data, id, body }) => data.moveToTrash('clients', id, body)],
  ['POST', '/api/clients/:id/restore', ({ data, id, body }) => data.restore('clients', id, body)],
  ['POST', '/api/clients/:id/erase', ({ data, id, body }) => data.erase('clients', id, body)],
  ['POST', '/api/leads/:id/trash', ({ data, id, body }) => data.moveToTrash('leads', id, body)],
  ['POST', '/api/leads/:id/restore', ({ data, id, body }) => data.restore('leads', id, body)],
  ['POST', '/api/leads/:id/erase', ({ data, id, body }) => data.erase('leads', id, body)],

  ['GET', '/api/executions', ({ data }) => data.listExecutions()],
  ['POST', '/api/executions/start', ({ data, body }) => data.startExecution(body)],
  ['POST', '/api/executions/finish', ({ data, body }) => data.finishExecution(body)],

  ['GET', '/api/history', ({ data, query }) => data.listHistory(query)],

  ['POST', '/api/import/preview', ({ data, body }) => data.previewImport(body)],
  ['POST', '/api/import', ({ data, body }) => data.runImport(body)],
  ['POST', '/api/export', ({ data }) => data.exportAll()],

  ['GET', '/api/team', ({ data }) => data.listTeam()],
  ['POST', '/api/team', ({ data, body }) => data.addTeammate(body)],
  ['PATCH', '/api/team/:id', ({ data, id, body }) => data.saveTeammate(id, body)],
];

export async function handleApi(request, data, about, connections, bucket, posting) {
  const url = new URL(request.url);
  if (url.pathname.startsWith('/api/content/')) return contentApi(request, url, data, bucket, readBody, posting);
  for (const [method, pattern, run] of ROUTES) {
    const match = new RegExp(`^${pattern.replace(':id', '([\\w-]{1,64})')}$`).exec(url.pathname);
    if (method !== request.method || !match) continue;
    const body = method === 'GET' ? undefined : await readBody(request);
    return Response.json(await run({ data, about, connections, body, id: match[1], query: Object.fromEntries(url.searchParams) }));
  }
  throw new Refusal(404, 'There is nothing at that address.');
}

async function readBody(request) {
  // Another website can't send this header for a signed-in person, so it can't save on their behalf.
  if (request.headers.get('x-client-board') !== '1') throw new Refusal(403, 'That request did not come from the app.');
  if (Number(request.headers.get('content-length')) > MAX_BODY) throw new Refusal(413, 'That is too big to send at once.');
  const text = await request.text();
  if (text.length > MAX_BODY) throw new Refusal(413, 'That is too big to send at once.');
  let body;
  try { body = JSON.parse(text); } catch { /* handled below */ }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Refusal(400, 'The app sent something it should not have.');
  return body;
}
