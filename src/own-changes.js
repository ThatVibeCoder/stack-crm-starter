// Your own changes to the database, in order. An update never touches this file, so yours stay when a newer version arrives.
//
// Each one is a file in migrations/ numbered from 9001, and its name goes in this list too, like '9001_own_last_call.sql'.
// Start the name of a table or field of your own with own_, so a newer version never brings one with the same name.
export const OWN_CHANGES = [
];

// The tables you made yourself, like 'own_visits', so a full copy and a backup hold them too. If one points at another, it goes
// after it. Each needs an id and an account_id, as in 0001_start.sql.
export const OWN_TABLES = [
];

// Only for a change of yours that adds something the scripts don't know, so they refuse it. The whole statement, word for word,
// and why nobody loses anything by it. The app that is online now has to keep working after it, so this is hardly ever right.
// Nothing here can let a change delete, drop or overwrite anything.
//   '9002_own_example.sql': [{ statement: 'CREATE UNIQUE INDEX ...', why: '...' }],
export const OWN_ALSO_ALLOWED = {
};
