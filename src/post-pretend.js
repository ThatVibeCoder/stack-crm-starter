// The demo has no transport or credentials. Time advances even with the app closed.
export const pretend = {
  id:'pretend', label:'Pretend service', cost:'Free. Nothing leaves this copy.',
  steps:'Link a made-up account. Then turn on automatic posting in Automations.',
  links:[], mediaNotice:'This only simulates the upload. No files leave this copy.',
  connect(profiles) {
    return {
      profiles:async () => profiles.map(({id,platform,handle}) => ({id,platform,handle})),
      validate() {},
      async upload({body}) {
        await body.cancel();
        return crypto.randomUUID();
      },
      prepare:(post,refs) => ({post,refs}),
      schedule:async (_,utc) => ({submissionId:crypto.randomUUID(),utc}),
      status:async ({utc}) => ({state:Date.parse(utc) <= Date.now() ? 'posted' : 'queued'}),
    };
  },
};
