import { openStagingDatabase } from '../../src/db/connection.js';
import { reconcileSalesOrder } from '../../src/workflows/salesData/reconciliation.js';
const [dbPath, platform, shopId, orderNo] = process.argv.slice(2);
if (!dbPath || !platform || !shopId || !orderNo) {
    throw new Error('reconcile worker requires dbPath, platform, shopId, and orderNo');
}
const db = openStagingDatabase(dbPath);
try {
    const result = await reconcileSalesOrder(db, { platform, shopId, orderNo }, { id: 'U-SA-01', name: '王娇娇' });
    process.stdout.write(JSON.stringify(result));
}
finally {
    await db.close();
}
