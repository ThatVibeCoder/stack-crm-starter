// Loaded into Cloudflare's tool by start.mjs, so the two always end together.
// It ends when start.mjs says so, and also when start.mjs is gone, however that happened: a closed window, a crash, or
// Windows, where stopping a program gives it no chance to stop the ones it started. Ending this way lets Cloudflare's
// tool shut its own engine down, which would otherwise stay behind and hold on to the address.
process.on('message', (message) => { if (message === 'shutdown') process.exit(0); });
process.on('disconnect', () => process.exit(0));
process.channel?.unref(); // waiting for that must not keep it open
