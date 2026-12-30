# Add a posting service

For an agent adding Buffer or another service. Keep sign-up, keys, consent, approval and all real commands with the owner. See [the owner guide](content.md#connect-a-posting-service).

**Why the service keeps time.** It can publish with the computer off. The CRM needs no timer or unattended login. A confirmed booking stays with that service even after Off. The CRM can read its receipt but cannot safely edit or cancel it by guessing which remote post matches.

1. Check the service's current public docs. Require a stable destination ID, future scheduling by exact instant, and status by the returned submission ID. If any is missing, leave automatic posting unavailable. A new login flow needs the owner's yes.
2. Follow `src/post-pretend.js`. Put the service in its own file, for example `src/post-buffer.js`. Export `service` with `id`, `label`, `cost`, `steps`, `links` (label and url), `mediaNotice` and `connect(key, request)`. Use the supplied request only, fixed hosts and no redirects, retries or logs. Keep prices, limits and platform rules in that file.
3. Return these methods. A snapshot has platform, destination, caption, ordered media metadata, optional cover, options and UTC time. Refuse unsupported formats before transfer.

| Method | Result |
| --- | --- |
| `profiles()` | List of id, platform and handle. Fail closed on errors. |
| `validate(snapshot)` | Throw a safe refusal for unsupported posts. |
| `upload({mime,bytes,body})` | A file reference from the service. Never send the key to an upload host. |
| `prepare(snapshot,refs)` | Request body. References are in order with the cover last. |
| `schedule(payload,utc)` | One request. Return submissionId and only a verified utc. |
| `status({submissionId,utc})` | Match the receipt. Return state queued for a matching instant, posted for verified publication with optional safe HTTPS url, otherwise checking. |

4. Register the module in `src/posting.js`. The recommended service is the one offered for new keys. Keep older adapters for outstanding work. Switching a key retires old receipt checks here. Check those jobs at the original service.
5. Run the posting tests with the new module and the first adapter removed from the registry. Supply fixtures for all supported formats, wrong destinations, missing IDs, slow responses and redirects. Local and practice always use pretend. No live calls in tests.

Keep all storage in `src/data.js`. Only a successful new claim in `src/content-delivery.js` permits dispatch. Never resume a claim. A crash may lose a send. A second attempt could duplicate it.
