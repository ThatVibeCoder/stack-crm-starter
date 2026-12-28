// Every file in migrations/, in order. A new file goes here too, or nothing starts, updates or publishes.
//
// The app can't look in that folder once it is online, so this is how it knows what its database must have had.
// If one is missing there, the app stays closed: see openData() in data.js.
export const CHANGES = [
  '0001_start.sql',
  '0002_next_steps_and_phone.sql',
];
