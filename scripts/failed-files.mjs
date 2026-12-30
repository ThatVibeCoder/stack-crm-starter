// Lists the test files that had a failure, one on each line, so `npm test` can run just those again.
import { relative } from 'node:path';

export default async function* failedFiles(events) {
  for await (const { type, data } of events) {
    if (type === 'test:fail') yield relative(process.cwd(), data.file ?? data.name).replaceAll('\\', '/') + '\n';
  }
}
