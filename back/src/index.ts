import { app } from './app.js'
import { exitOnCrash } from './lib/crashExit';
// Start the email worker — must be imported so the Worker instance is created
// and begins listening to the Redis queue
import { emailWorker } from "./workers/email.worker";
import { relayWorker } from "./workers/relay.worker";
import { orderWorker } from "./workers/order.worker";
import { followUpWorker } from "./workers/followUp.worker";
import "./workers/sessionCheck.worker";
import { startToolServer } from './grpc/tool.server.js';


const PORT = process.env.PORT ?? 3000;



const server = app.listen(PORT, () => {

  console.log(`[Server] Running on port ${PORT}`);
  console.log(`[EmailWorker] Listening for email jobs`);
});

exitOnCrash(() => {
  server.close();
  return Promise.all([emailWorker, relayWorker, orderWorker, followUpWorker].map((worker) => worker.close()));
});

startToolServer().catch((err) => {
  console.error('[gRPC] ToolService failed to start (non-fatal):', err);
});