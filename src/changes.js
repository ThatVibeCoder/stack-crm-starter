// Every file in migrations/, in order. A new file goes here too, or nothing starts, updates or publishes.
// This list is the template's, and an update replaces it. An owner's own, from 9001, go in own-changes.js.
//
// The app can't look in that folder once it is online, so this is how it knows what its database must have had.
// If one is missing there, the app stays closed: see openData() in data.js.
import { OWN_CHANGES } from './own-changes.js';

export const CHANGES = [
  '0001_start.sql',
  '0002_next_steps_and_phone.sql',
  '0003_monthly_tasks.sql',
  '0004_task_list.sql',
  '0005_meetings_and_setup.sql',
  '0006_content.sql',
  '0007_posting.sql',
  '0008_executions.sql',
  ...OWN_CHANGES,
];
