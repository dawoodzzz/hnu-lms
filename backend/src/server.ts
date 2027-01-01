import {startQuizClock} from "./modules/teaching/quiz.ts";
import {startBatchWorker} from "./modules/teaching/aiQueue.ts";
import { startDelivery } from "./modules/registration/notices.ts";
import { cleanup } from "./modules/academics/storage.ts";
import { config, production } from "./config.ts";
import { checkProductionData } from "./production.ts";
import { connect } from "./db.ts";
import { createApp } from "./app.ts";

const db = connect();
await db.$connect();
await db.authSession.count();
if (production) await checkProductionData(db);
let stopping = false;
const delivery = config.RECOVERY ? undefined : startDelivery(db);
const quizzes=config.RECOVERY ? undefined : startQuizClock(db);
const stopBatchWorker=config.GRADING_OFFLINE || config.RECOVERY ? () => {} : startBatchWorker(db);
const maintain=()=>cleanup(db).catch(()=>console.error("Scheduled storage cleanup failed."));
if(config.CLAMD_HOST && !config.RECOVERY) { void maintain();setInterval(maintain,3600000).unref(); }
const server = createApp(db, undefined, () => stopping).listen(config.PORT, config.HOST, () => {
  console.log(`HNU API listening on http://${config.HOST}:${config.PORT}`);
});
server.requestTimeout = 600_000;
function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(delivery);
  clearInterval(quizzes);
  stopBatchWorker();
  const deadline = setTimeout(() => { server.closeAllConnections(); process.exit(1); }, 30_000);
  deadline.unref();
  server.close(async () => {
    await db.$disconnect();
    clearTimeout(deadline);
  });
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
