// Your own changes to the database, in order. An update never touches this file, so yours stay when a newer version arrives.
//
// Each one is a file in migrations/ numbered from 9001, and its name goes in this list too, like '9001_own_last_call.sql'.
// Start the name of a table or field of your own with own_, so a newer version never brings one with the same name.
export const OWN_CHANGES = [
];

// The tables you made yourself, like 'own_visits', in the order they are made, so a full copy and a backup hold them too.
export const OWN_TABLES = [
];

// Only for a rule that something may be there once, on a table that is there already: CREATE UNIQUE INDEX, or ADD CONSTRAINT ... UNIQUE.
// The whole statement, word for word, and why nobody loses anything by it. The app that is online now has to keep working after it.
// Nothing else can be named here. docs/changing-the-app.md has a table that works, and what to write instead of the rest.
//   '9002_own_example.sql': [{ statement: 'CREATE UNIQUE INDEX ...', why: '...' }],
export const OWN_ALSO_ALLOWED = {
};
